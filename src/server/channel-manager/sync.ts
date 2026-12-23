import { and, asc, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { db, schema } from "../db.ts";
import { UserError } from "../errors.ts";
import { bookingSources } from "../../lib/reservation-source.ts";
import { reservation, type Snapshot, type Scope } from "./client.ts";
import { createHabenContact, listHabenContacts } from "../haben-api.ts";
import {
  createReservation,
  updateReservation,
  cancelReservation,
  ReservationError,
  RoomOccupiedError,
} from "../pms/reservations.ts";
const { channelConfig: config, channelEvents: events, pmsReservations: reservations } = schema;

class Conflict extends UserError {}
type Job = typeof events.$inferSelect;

async function apply(job: Job, mapping: Record<string, string>, scope: Scope) {
  const remote = await reservation(scope, job.remoteId);
  if (remote.id !== job.remoteId || remote.hotel !== job.hotel) throw new Conflict("Hotelzuordnung prüfen.");
  if (remote.listing !== scope.listing) throw new Conflict("Zimmerzuordnung prüfen.");
  return applyReservation(job, mapping, remote);
}

async function applyReservation(job: Job, mapping: Record<string, string>, remote: Snapshot) {
  const source = "booking:" + job.hotel;
  const version = new Date(remote.updatedAt);
  if (!remote.updatedAt || !Number.isFinite(version.getTime())) throw new Conflict("Versionsdatum fehlt.");
  const same = and(eq(events.hotel, job.hotel), eq(events.remoteId, job.remoteId));
  const [previous] = await db
    .select()
    .from(events)
    .where(and(same, isNotNull(events.version)))
    .orderBy(desc(events.version))
    .limit(1);
  if (previous?.version && previous.version > version) throw new Error("replica");
  if (job.kind === "reservation.cancelled" && remote.status !== "cancelled") throw new Error("pending cancellation");
  if (previous?.version?.getTime() === version.getTime() && remote.status !== "cancelled") return version;

  const [local] = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.externalSource, source), eq(reservations.externalId, job.remoteId)));
  if (remote.status === "cancelled") {
    if (local?.status === "confirmed") {
      const [pending] = await db
        .select()
        .from(events)
        .where(and(same, inArray(events.kind, ["internal-cancel", "repull-only"])))
        .limit(1);
      if (pending && job.kind !== "reservation.cancelled")
        throw new Conflict("Storno nur im Channel Manager. Bestätigung von Booking.com ausstehend.");
      await cancelReservation("channel-manager", local.id);
    }
    return version;
  }
  if (remote.status !== "confirmed") throw new Conflict("Buchungsstatus im Channel Manager prüfen.");
  if (local?.status === "canceled" || local?.invoiceId)
    throw new Conflict("Lokales Storno oder Rechnung vorhanden. Änderung manuell prüfen.");

  const listing = remote.listing;
  const rooms = Object.keys(mapping).filter((id) => mapping[id] === listing);
  if (!rooms.length) throw new Conflict("Zimmerzuordnung fehlt für Listing " + listing);
  rooms.sort((a, b) => Number(b === local?.roomId) - Number(a === local?.roomId));
  const name = remote.name?.trim();
  const occupancy = Number(remote.occupancy);
  const total = remote.price;
  const { currency, checkIn, checkOut } = remote;
  if (
    !name ||
    !Number.isInteger(occupancy) ||
    occupancy < 1 ||
    !checkIn ||
    !checkOut ||
    checkOut <= checkIn ||
    total == null ||
    !/^\d+(\.\d+)?$/.test(String(total)) ||
    !Number.isFinite(Number(total)) ||
    currency !== "EUR"
  )
    throw new Conflict("Gast, Belegung, Zeitraum oder EUR-Gesamtpreis prüfen.");
  const nights = (Date.parse(checkOut) - Date.parse(checkIn)) / 86400000;
  const cents = Math.round(Number(total) * 100);
  const quantity = cents % nights === 0 ? nights : 1;
  const description = [name, total + " " + currency, remote.notes].filter(Boolean).join(" · ");
  const [cached] = await db
    .select()
    .from(events)
    .where(and(same, isNotNull(events.contact)))
    .orderBy(desc(events.received))
    .limit(1);
  let contactId = cached?.contact ?? local?.contactId;
  if (contactId) {
    const contacts = await listHabenContacts();
    const contact = contacts.find((c) => c.id === contactId);
    // Never rename a shared accounting contact when the guest changes.
    if (!contact || contact.archived || contact.name.trim() !== name) contactId = undefined;
  }
  if (!contactId) {
    contactId = (await createHabenContact({ name })).id;
    await db.update(events).set({ contact: contactId }).where(eq(events.eventId, job.eventId));
  }
  for (const roomId of rooms) {
    const input = {
      contactId,
      source: bookingSources.booking,
      bookingNumber: remote.confirmationCode?.trim() || undefined,
      items: [
        {
          roomId,
          occupancy,
          arrivalDate: checkIn,
          departureDate: checkOut,
          quantity: quantity * 1000,
          unitPrice: cents / quantity,
          description,
        },
      ],
    };
    try {
      if (local) await updateReservation("channel-manager", local.id, input);
      else await createReservation("channel-manager", input, { externalSource: source, externalId: job.remoteId });
      break;
    } catch (error) {
      if (!(error instanceof RoomOccupiedError) || roomId === rooms.at(-1)) throw error;
    }
  }
  return version;
}

// Serialize the read of the authoritative snapshot and the PMS write across app instances.
export async function processNext(scope: Scope) {
  const configWhere = eq(config.hotel, scope.hotel);
  const eventWhere = eq(events.hotel, scope.hotel);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(config).where(configWhere).for("update", { skipLocked: true });
    if (!row || !Object.values(row.mapping).includes(scope.listing)) return false;
    const [job] = await tx
      .select()
      .from(events)
      .where(and(eventWhere, lte(events.due, new Date())))
      .orderBy(asc(events.due))
      .limit(1);
    if (!job) return false;
    const attempts = job.attempts + 1;
    try {
      const version = await apply(job, row.mapping, scope);
      await tx.update(events).set({ due: null, error: null, version, attempts }).where(eq(events.eventId, job.eventId));
      await tx
        .update(events)
        .set({ error: null, due: null })
        .where(
          and(
            eventWhere,
            eq(events.remoteId, job.remoteId),
            isNotNull(events.error),
            lte(events.received, job.received),
          ),
        );
      await tx.update(config).set({ lastSuccess: new Date() }).where(configWhere);
    } catch (cause) {
      const conflict = cause instanceof Conflict || cause instanceof ReservationError;
      const due = conflict || attempts >= 8 ? null : new Date(Date.now() + 15000 * 2 ** (attempts - 1));
      const error = conflict
        ? cause.message
        : "Channel Manager oder PMS nicht verfügbar. Verbindung und Buchungsdaten prüfen.";
      await tx.update(events).set({ attempts, error, due }).where(eq(events.eventId, job.eventId));
    }
    return true;
  });
}

export async function drain(scope: Scope) {
  for (let count = 0; count < 30 && (await processNext(scope)); count++) {
    /* bounded batch */
  }
}
