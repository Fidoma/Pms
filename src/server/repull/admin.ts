import { timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, inArray, count } from "drizzle-orm";
import type { z } from "zod";
import type { command } from "../functions/repull.ts";
import { db, schema } from "../db.ts";
import { env } from "../env.ts";
import { UserError } from "../errors.ts";
import { configured, bookingConnection, connectUrl, fingerprint, hotel, sdk, upcoming } from "./adapter.ts";
import { active, configWhere, drain, eventWhere, settings, source } from "./sync.ts";

const { repullConfig: config, repullEvents: events, pmsRooms: rooms } = schema;

export async function alertCount() {
  if (!hotel) return 0;
  const [result] = await db.select({ n: count() }).from(events).where(and(eventWhere, isNotNull(events.error)));
  const row = await settings();
  return Number(result?.n ?? 0) + Number(Boolean(row?.importError || (row?.enabledFor && !active(row))));
}

export async function enqueueImport(today: string) {
  const ids = new Set<string>();
  for await (const id of upcoming(today)) ids.add(id);
  if (ids.size) await db.insert(events).values([...ids].map(remoteId => ({
    hotel, eventId: crypto.randomUUID(), kind: "import", remoteId,
  })));
  await db.update(config).set({ importError: false, ...(ids.size ? {} : { lastSuccess: new Date() }) }).where(configWhere);
}

async function checkHotel() {
  const detail = await sdk().hotels.get(source);
  if (!detail.roomTypes?.length || detail.roomTypes.some(t => !t.listingId || !t.unitCount))
    throw new UserError("Zimmerdaten unvollständig. Repull-Import und Tarif prüfen.");
  return detail.roomTypes.map(t => ({ id: String(t.listingId), name: t.name || String(t.listingId), units: t.unitCount! }));
}

export async function manage(data: z.output<typeof command>) {
  const expected = Buffer.from(process.env.REPULL_ADMIN_TOKEN ?? "");
  const provided = Buffer.from(data.token);
  if (expected.length < 32 || expected.length !== provided.length || !timingSafeEqual(expected, provided))
    throw new UserError("Verwaltungsschlüssel fehlt oder ist ungültig.");
  const row = await settings();
  let url = "";
  let connection: Awaited<ReturnType<typeof bookingConnection>> | null = null;
  let listings: Awaited<ReturnType<typeof checkHotel>> | null = null;
  try {
    switch (data.action) {
      case "connect":
        if (!env().PMS_PUBLIC_URL) throw new UserError("PMS_PUBLIC_URL für die Rückkehr aus Booking Connect festlegen.");
        url = await connectUrl(new URL("/", env().PMS_PUBLIC_URL).href);
        break;
      case "check":
        connection = await bookingConnection();
        if (!connection.needsMapping) listings = await checkHotel();
        break;
      case "disable":
        await db.update(config).set({ enabledFor: null }).where(configWhere);
        break;
      case "enable": {
        if (!fingerprint || row?.verified !== fingerprint) throw new UserError("Zuerst Schlüssel, Hotel-ID und signierten Webhook-Ping prüfen.");
        if ((await bookingConnection()).needsMapping) throw new UserError("Zuerst die Zimmer in Repull Connect zuordnen.");
        listings = await checkHotel();
        const ids = Object.keys(data.mapping);
        const available = await db.select().from(rooms).where(and(isNull(rooms.archivedAt), inArray(rooms.id, ids)));
        if (!ids.length || ids.length > 5 || available.length !== ids.length ||
            Object.values(data.mapping).some(id => !listings?.some(l => l.id === id)) ||
            listings.some(l => Object.values(data.mapping).filter(id => id === l.id).length !== l.units))
          throw new UserError("Alle Booking.com-Zimmer entsprechend der Kategoriegröße zuordnen (maximal fünf).");
        await db.update(config).set({ mapping: data.mapping, enabledFor: fingerprint }).where(configWhere);
        break;
      }
      case "sync":
      case "retry":
        if (!active(row)) throw new UserError("Repull zuerst aktivieren.");
        if (data.action === "sync") {
          await enqueueImport(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date()));
        } else if (data.eventId) {
          await db.update(events).set({ due: new Date(), attempts: 0 }).where(and(eventWhere, eq(events.eventId, data.eventId), isNotNull(events.error)));
        }
        void drain();
    }
  } catch (error) {
    if (data.action === "sync" && active(row)) await db.update(config).set({ importError: true }).where(configWhere);
    throw error instanceof UserError ? error : new UserError("Repull-Anfrage fehlgeschlagen. API-Schlüssel, Hotel-ID und Kontingent prüfen.");
  }
  const current = await settings();
  const errors = await db.select({ id: events.eventId, remote: events.remoteId, error: events.error, attempts: events.attempts, due: events.due })
    .from(events).where(and(eventWhere, isNotNull(events.error))).orderBy(desc(events.received)).limit(50);
  const [pending] = await db.select({ n: count() }).from(events).where(and(eventWhere, isNotNull(events.due)));
  return { hotel, configured, verified: Boolean(fingerprint && current?.verified === fingerprint), enabled: active(current),
    mapping: current?.mapping ?? {}, last: current?.lastSuccess ?? null, errors, pending: pending?.n ?? 0,
    importError: current?.importError ?? false, url, listings, connection };
}
