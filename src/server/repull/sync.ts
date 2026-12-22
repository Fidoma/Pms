import { and, asc, desc, eq, isNotNull, lte } from "drizzle-orm";
import { db, schema } from "../db.ts";
import { UserError } from "../errors.ts";
import { bookingSources } from "../../lib/reservation-source.ts";
import { sandboxBatch } from "./sandbox.ts";
import { createHabenContact, listHabenContacts } from "../haben-api.ts";
import { createReservation, updateReservation, cancelReservation, ReservationError, RoomOccupiedError } from "../pms/reservations.ts";
import { fingerprint, hotel, sdk, webhookConfigured } from "./adapter.ts";

const { repullConfig: config, repullEvents: events, pmsReservations: reservations } = schema;
export const source = "booking:" + hotel;
export const ready = (row?: typeof config.$inferSelect) => Boolean(fingerprint && row?.enabledFor === fingerprint);
export const active = (row?: typeof config.$inferSelect) => webhookConfigured && ready(row) && row?.verified === fingerprint;
export const configWhere = eq(config.hotel, hotel);
export const eventWhere = eq(events.hotel, hotel);
export async function settings() {
  const [row] = await db.select().from(config).where(configWhere);
  return row;
}

class Conflict extends UserError {}
type Job = typeof events.$inferSelect;

async function apply(job: Job, mapping: Record<string, string>) {
  const remote = await sdk().reservations.get(job.remoteId);
  if (String(remote.id) !== job.remoteId || remote.account?.provider !== "booking" ||
      String(remote.account.externalAccountId) !== hotel) throw new Conflict("Hotelzuordnung prüfen.");
  return applyReservation(job, mapping, remote);
}

type Snapshot = Awaited<ReturnType<typeof sandboxBatch>>["rows"][number];

async function applyReservation(job: Job, mapping: Record<string, string>, remote: Snapshot, euroCents?: number) {
  const source = "booking:" + job.hotel;
  const version = new Date(remote.updatedAt);
  if (!remote.updatedAt || !Number.isFinite(version.getTime())) throw new Conflict("Versionsdatum fehlt.");
  const same = and(eq(events.hotel, job.hotel), eq(events.remoteId, job.remoteId));
  const [previous] = await db.select().from(events).where(and(same, isNotNull(events.version))).orderBy(desc(events.version)).limit(1);
  if (previous?.version && previous.version > version) throw new Error("replica");
  if (job.kind === "reservation.cancelled" && remote.status !== "cancelled") throw new Error("pending cancellation");
  if (previous?.version?.getTime() === version.getTime() && remote.status !== "cancelled") return version;

  const [local] = await db.select().from(reservations).where(and(eq(reservations.externalSource, source), eq(reservations.externalId, job.remoteId)));
  if (remote.status === "cancelled") {
    if (local?.status === "confirmed") {
      const [pending] = await db.select().from(events).where(and(same, eq(events.kind, "repull-only"))).limit(1);
      if (pending && job.kind !== "reservation.cancelled") throw new Conflict("Storno nur in Repull. Bestätigung von Booking.com ausstehend.");
      await cancelReservation("repull", local.id);
    }
    return version;
  }
  if (remote.status !== "confirmed") throw new Conflict("Buchungsstatus bei Repull prüfen.");
  if (local?.status === "canceled" || local?.invoiceId) throw new Conflict("Lokales Storno oder Rechnung vorhanden. Änderung manuell prüfen.");

  const listing = String(remote.listingId);
  const rooms = Object.keys(mapping).filter(id => mapping[id] === listing);
  if (!rooms.length) throw new Conflict("Zimmerzuordnung fehlt für Listing " + listing);
  rooms.sort((a, b) => Number(b === local?.roomId) - Number(a === local?.roomId));
  const name = remote.guestName?.trim() || [remote.primaryGuest?.firstName, remote.primaryGuest?.lastName].filter(Boolean).join(" ");
  const occupancy = Number(remote.occupancy?.total ?? (typeof remote.guestDetails === 'number' ? remote.guestDetails : remote.guestDetails?.numberOfGuests));
  const nights = (Date.parse(remote.checkOut) - Date.parse(remote.checkIn)) / 86400000;
  const total = remote.totalPrice ?? remote.financials?.totalPrice;
  const currency = remote.currency ?? remote.financials?.currency;
  if (!name || !Number.isInteger(occupancy) || occupancy < 1 || !Number.isInteger(nights) || nights < 1 || total == null || !/^\d+(\.\d+)?$/.test(String(total)) || !Number.isFinite(Number(total)) || !currency || (currency !== "EUR" && euroCents == null))
    throw new Conflict("Gast, Belegung, Zeitraum oder EUR-Gesamtpreis prüfen.");
  const cents = currency === "EUR" ? Math.round(Number(total) * 100) : euroCents!;
  // A single package price preserves the exact total if the nightly amount would round.
  const quantity = cents % nights === 0 ? nights : 1;
  const description = [name, total + " " + currency,
    remote.guestNotes, ...(Array.isArray(remote.specialRequests) ? remote.specialRequests : [remote.specialRequests])].filter(Boolean).join(" · ");
  const [cached] = await db.select().from(events).where(and(same, isNotNull(events.contact))).orderBy(desc(events.received)).limit(1);
  let contactId = cached?.contact ?? local?.contactId;
  if (contactId) {
    const contacts = await listHabenContacts();
    const contact = contacts.find(c => c.id === contactId);
    // Never rename a shared accounting contact when the guest changes.
    if (!contact || contact.archived || contact.name.trim() !== name) contactId = undefined;
  }
  if (!contactId) {
    contactId = (await createHabenContact({ name })).id;
    await db.update(events).set({ contact: contactId }).where(eq(events.eventId, job.eventId));
  }
  for (const roomId of rooms) {
    const input = { contactId, source: bookingSources.booking, bookingNumber: remote.confirmationCode?.trim() || undefined, items: [{ roomId, occupancy, arrivalDate: remote.checkIn, departureDate: remote.checkOut,
      quantity: quantity * 1000, unitPrice: cents / quantity, description }] };
    try {
      if (local) await updateReservation("repull", local.id, input);
      else await createReservation("repull", input, { externalSource: source, externalId: job.remoteId });
      break;
    } catch (error) {
      if (!(error instanceof RoomOccupiedError) || roomId === rooms.at(-1)) throw error;
    }
  }
  return version;
}

// Serialize the read of the authoritative snapshot and the PMS write across app instances.
export async function processNext() {
  if (!fingerprint) return false;
  return db.transaction(async tx => {
    const [row] = await tx.select().from(config).where(configWhere).for("update", { skipLocked: true });
    if (!row || !ready(row)) return false;
    const [job] = await tx.select().from(events).where(and(eventWhere, lte(events.due, new Date()),
      active(row) ? undefined : eq(events.kind, "import")))
      .orderBy(asc(events.due)).limit(1);
    if (!job) return false;
    const attempts = job.attempts + 1;
    try {
      const version = await apply(job, row.mapping);
      await tx.update(events).set({ due: null, error: null, version, attempts }).where(eq(events.eventId, job.eventId));
      await tx.update(events).set({ error: null, due: null }).where(and(eventWhere, eq(events.remoteId, job.remoteId),
        isNotNull(events.error), lte(events.received, job.received)));
      await tx.update(config).set({ lastSuccess: new Date() }).where(configWhere);
    } catch (cause) {
      const conflict = cause instanceof Conflict || cause instanceof ReservationError;
      const due = conflict || attempts >= 8 ? null : new Date(Date.now() + 15000 * 2 ** (attempts - 1));
      const error = conflict ? cause.message : "Repull oder PMS nicht verfügbar. Verbindung und Buchungsdaten prüfen.";
      await tx.update(events).set({ attempts, error, due }).where(eq(events.eventId, job.eventId));
    }
    return true;
  });
}

let running = false;
export async function drain() {
  if (running || !fingerprint) return;
  running = true;
  try {
    for (let count = 0; count < 30 && await processNext(); count++) { /* bounded batch */ }
  } catch {
    console.error("Repull-Aufträge konnten nicht verarbeitet werden.");
  } finally { running = false; }
}

export async function importSandboxBatch(input: {
  workspace: string;
  selections: { id: string; version: string; roomId?: string; euroCents?: number }[];
}) {
  const { workspace, rows } = await sandboxBatch();
  const scope = "sandbox:" + workspace;
  if (input.workspace !== workspace || input.selections.some(s => !rows.some(r => String(r.id) === s.id && r.updatedAt === s.version)))
    throw new UserError("Buchungen wurden geändert. Bitte erneut abrufen.");
  await db.insert(config).values({ hotel: scope }).onConflictDoNothing();
  const results = [];
  for (const selection of input.selections) {
    const remote = rows.find(r => String(r.id) === selection.id)!;
    const mapping = selection.roomId ? { [selection.roomId]: String(remote.listingId) } : {};
    const result = await db.transaction(async tx => {
      await tx.select().from(config).where(eq(config.hotel, scope)).for("update");
      const [job] = await db.insert(events).values({
        eventId: crypto.randomUUID(), hotel: scope, remoteId: selection.id, kind: "import", due: null,
      }).returning();
      try {
        const version = await applyReservation(job!, mapping, remote, selection.euroCents);
        await tx.update(events).set({ version, attempts: 1 }).where(eq(events.eventId, job!.eventId));
        return "Abgeglichen";
      } catch (cause) {
        const error = cause instanceof Conflict || cause instanceof ReservationError ? cause.message : "Abgleich fehlgeschlagen. Bitte erneut versuchen.";
        await tx.update(events).set({ error, attempts: 1 }).where(eq(events.eventId, job!.eventId));
        return error;
      }
    });
    results.push({ id: selection.id, result });
  }
  return results;
}
