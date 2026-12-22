import { and, count, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db.ts";
import { UserError } from "../errors.ts";
import { configured, bookingConnection, fingerprint, hotel, mode, roomMapping, sdk, upcoming, webhookConfigured } from "./adapter.ts";
import { active, configWhere, drain, eventWhere, importSandboxBatch, settings, source } from "./sync.ts";
import { sandboxBatch } from "./sandbox.ts";

const { repullConfig: config, repullEvents: events, pmsRooms: rooms } = schema;

export async function alertCount() {
  if (mode !== "live" || !hotel) return 0;
  const [result] = await db.select({ n: count() }).from(events).where(and(eventWhere, isNotNull(events.error)));
  const row = await settings();
  return Number(result?.n ?? 0) + Number(Boolean(row?.importError || (webhookConfigured && !active(row))));
}

export async function enqueueImport(today: string) {
  const ids = new Set<string>();
  for await (const id of upcoming(today)) ids.add(id);
  if (ids.size) await db.insert(events).values([...ids].map(remoteId => ({
    hotel, eventId: crypto.randomUUID(), kind: "import", remoteId,
  })));
  await db.update(config).set({ importError: false, ...(ids.size ? {} : { lastSuccess: new Date() }) }).where(configWhere);
}

async function resolveRooms() {
  let parsed: unknown;
  try { parsed = JSON.parse(roomMapping); } catch { throw new UserError("REPULL_ROOM_MAPPING enthält ungültiges JSON."); }
  const input = z.record(z.string().min(1), z.string().regex(/^\d+$/)).safeParse(parsed);
  if (!input.success || !Object.keys(input.data).length) throw new UserError("Zimmerzuordnung in REPULL_ROOM_MAPPING fehlt oder ist ungültig.");
  const available = await db.select().from(rooms).where(isNull(rooms.archivedAt));
  const mapping: Record<string, string> = {};
  for (const [number, listing] of Object.entries(input.data)) {
    const room = available.find(r => r.number === number);
    if (!room) throw new UserError("Ein zugeordnetes PMS-Zimmer fehlt oder ist archiviert.");
    mapping[room.id] = listing;
  }
  return mapping;
}

async function checkLive(mapping: Record<string, string>) {
  if (!fingerprint) throw new UserError("Booking.com-Hotel-ID fehlt oder ist ungültig.");
  await bookingConnection();
  const { roomTypes } = await sdk().hotels.get(source);
  const ids = Object.values(mapping);
  if (!roomTypes?.length || ids.length > 5 || ids.some(id => !roomTypes.some(t => String(t.listingId) === id)) ||
      roomTypes.some(t => !t.listingId || !t.unitCount || ids.filter(id => id === String(t.listingId)).length !== t.unitCount))
    throw new UserError("Zimmerzuordnung stimmt nicht mit den Booking.com-Kategorien und Zimmerzahlen überein.");
}

function failure(error: unknown) {
  if (error instanceof UserError) return error.message;
  const status = (error as { status?: number })?.status;
  if (status === 401 || status === 403) return "Repull hat den API-Schlüssel oder den Zugriff abgelehnt.";
  if (status === 404) return "Hotel oder Buchung bei Repull nicht gefunden.";
  if (status === 429) return "Repull hat das Anfragelimit erreicht.";
  return "Repull oder PMS nicht erreichbar. Bitte erneut versuchen.";
}

async function run(sync: boolean) {
  try {
    if (mode !== "live" && mode !== "sandbox") throw new UserError("Integration in REPULL_MODE deaktiviert oder ungültig.");
    if (!configured) throw new UserError("REPULL_API_KEY fehlt.");
    const mapping = await resolveRooms();
    if (mode === "sandbox") {
      const { workspace, rows } = await sandboxBatch();
      const selections = rows.map(r => {
        const roomId = Object.keys(mapping).find(id => mapping[id] === String(r.listingId));
        if (!roomId) throw new UserError("Zimmerzuordnung für Sandbox-Listing " + r.listingId + " fehlt.");
        return { id: String(r.id), version: r.updatedAt, roomId };
      });
      if (sync && selections.length) {
        const results = await importSandboxBatch({ workspace, selections });
        const failed = results.find(r => r.result !== "Abgeglichen");
        if (failed) throw new UserError(failed.result);
      }
      return { ok: true, detail: sync ? "Sandbox synchronisiert" : "Sandbox" };
    }
    await checkLive(mapping);
    if (sync) {
      const values = { mapping, enabledFor: fingerprint };
      await db.insert(config).values({ hotel, ...values }).onConflictDoUpdate({ target: config.hotel, set: values });
      try {
        await enqueueImport(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date()));
      } catch (error) {
        await db.update(config).set({ importError: true }).where(configWhere);
        throw error;
      }
      await drain();
    }
    const row = await settings();
    const [problem] = await db.select({ error: events.error }).from(events)
      .where(and(eventWhere, isNotNull(events.error))).orderBy(desc(events.received)).limit(1);
    if (problem?.error) throw new UserError(problem.error);
    if (row?.importError) throw new UserError("Letzter Abruf fehlgeschlagen. Bitte erneut synchronisieren.");
    if (webhookConfigured && !active(row)) throw new UserError(row?.verified !== fingerprint
      ? "Signierter Webhook-Test ausstehend." : "Ersten manuellen Abgleich starten.");
    const [pending] = await db.select({ id: events.eventId }).from(events).where(and(eventWhere, isNotNull(events.due))).limit(1);
    return { ok: true, detail: pending ? "Abgleich läuft" : sync ? "Synchronisiert" : active(row) ? "" : "Manueller Abruf" };
  } catch (error) {
    return { ok: false, detail: failure(error) };
  }
}

let inFlight: ReturnType<typeof run> | undefined;
export function synchronize() {
  return inFlight ??= run(true).finally(() => { inFlight = undefined; });
}
export function status() {
  return inFlight ?? run(false);
}
