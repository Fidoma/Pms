import { and, count, desc, eq, gt, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { db, schema } from "../db.ts";
import { UserError } from "../errors.ts";
import { acknowledge, configured, inventory, poll, refresh, type Scope } from "./client.ts";
import { drain } from "./sync.ts";

const {
  channelConfig: config,
  channelEvents: events,
  pmsRooms: rooms,
  pmsReservationItems: items,
  pmsReservations: reservations,
} = schema;
let lastHotel: string | undefined;
let backgroundError = "";

export async function alertCount() {
  if (!configured) return 0;
  if (!lastHotel) return Number(Boolean(backgroundError));
  const [result] = await db
    .select({ n: count() })
    .from(events)
    .where(and(eq(events.hotel, lastHotel), isNotNull(events.error)));
  return Number(result?.n ?? 0) + Number(Boolean(backgroundError));
}

// Only send occupancy outside this channel. Its own bookings are already reflected in rooms to sell.
export async function occupiedNights(scope: Scope, roomIds: string[], today: string) {
  const rows = await db
    .select({ start: items.arrivalDate, end: items.departureDate })
    .from(items)
    .innerJoin(reservations, eq(reservations.id, items.reservationId))
    .where(
      and(
        inArray(items.roomId, roomIds),
        isNull(items.canceledAt),
        gt(items.departureDate, today),
        eq(reservations.status, "confirmed"),
        or(isNull(reservations.externalSource), ne(reservations.externalSource, "booking:" + scope.hotel)),
      ),
    );
  const counts: Record<string, number> = {};
  for (const row of rows) {
    for (let t = Date.parse(row.start < today ? today : row.start); t < Date.parse(row.end); t += 86400000) {
      const night = new Date(t).toISOString().slice(0, 10);
      counts[night] = (counts[night] ?? 0) + 1;
    }
  }
  return counts;
}

type Feed = Awaited<ReturnType<typeof poll>>;

async function selectedRooms({ hotel, listing }: Scope) {
  const [row] = await db.select({ mapping: config.mapping }).from(config).where(eq(config.hotel, hotel));
  return Object.entries(row?.mapping ?? {})
    .filter(([, id]) => id === listing)
    .map(([id]) => id);
}

export async function roomSelection() {
  const { hotel, listing, name, units } = await poll();
  return { hotel, listing, name, units, roomIds: await selectedRooms({ hotel, listing }) };
}

async function resolveRooms(feed: Feed) {
  const ids = await selectedRooms(feed);
  if (ids.length !== feed.units)
    throw new UserError(`Bitte genau ${feed.units} Zimmer für das Booking.com-Listing auswählen.`);
  const available = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(isNull(rooms.archivedAt), inArray(rooms.id, ids)));
  if (available.length !== ids.length)
    throw new UserError("Ein zugeordnetes Zimmer fehlt oder ist archiviert. Bitte die Zimmerauswahl aktualisieren.");
  return ids;
}

export async function ingest(feed: Feed) {
  const { hotel, listing } = feed;
  const scope = { hotel, listing };
  const roomIds = await resolveRooms(feed);
  if (feed.events.length) {
    await db
      .insert(events)
      .values(feed.events.map((event) => ({ ...event, hotel })))
      .onConflictDoNothing();
    await acknowledge(
      scope,
      feed.events.map((event) => event.eventId),
    );
  }
  return roomIds;
}

async function run(action: "status" | "sync" | "background") {
  try {
    const feed = await poll();
    const scope = { hotel: feed.hotel, listing: feed.listing };
    lastHotel = feed.hotel;
    const ids = action === "status" ? await resolveRooms(feed) : await ingest(feed);
    let webhook = false;
    if (action !== "background") {
      const result = await refresh(scope, action === "sync");
      webhook = result.webhook;
      if (action === "sync") {
        const jobs = [...new Set(result.ids)].map((remoteId) => ({
          hotel: scope.hotel,
          kind: "import",
          remoteId,
          eventId: crypto.randomUUID(),
        }));
        if (jobs.length) await db.insert(events).values(jobs);
        await db
          .update(config)
          .set({ importError: false, ...(jobs.length ? {} : { lastSuccess: new Date() }) })
          .where(eq(config.hotel, scope.hotel));
      }
    }
    if (action !== "status") {
      await drain(scope);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
      await inventory(scope, await occupiedNights(scope, ids, today));
      backgroundError = "";
    }
    if (action === "status" && backgroundError) return { ok: false, detail: backgroundError };
    const same = eq(events.hotel, scope.hotel);
    const [problem] = await db
      .select({ error: events.error })
      .from(events)
      .where(and(same, isNotNull(events.error)))
      .orderBy(desc(events.received))
      .limit(1);
    if (problem?.error) return { ok: false, detail: problem.error };
    const [row] = await db.select().from(config).where(eq(config.hotel, scope.hotel));
    if (row?.importError) return { ok: false, detail: "Letzter Abruf fehlgeschlagen. Bitte erneut synchronisieren." };
    const [pending] = await db
      .select({ id: events.eventId })
      .from(events)
      .where(and(same, isNotNull(events.due)))
      .limit(1);
    return {
      ok: true,
      detail: pending ? "Abgleich läuft" : action === "sync" ? "Synchronisiert" : webhook ? "" : "Manueller Abruf",
    };
  } catch (error) {
    const detail =
      error instanceof UserError ? error.message : "Channel Manager nicht erreichbar oder ungültige Antwort.";
    if (action !== "status") backgroundError = detail;
    if (action === "sync" && lastHotel)
      await db
        .update(config)
        .set({ importError: true })
        .where(eq(config.hotel, lastHotel))
        .catch(() => undefined);
    return { ok: false, detail };
  }
}

let current: ReturnType<typeof run> | undefined;
let manual: ReturnType<typeof run> | undefined;
export function synchronize() {
  if (!manual) {
    const previous = current;
    manual = (async () => {
      await previous;
      return run("sync");
    })().finally(() => {
      manual = undefined;
    });
  }
  return manual;
}
export function status() {
  return manual ?? run("status");
}
export function tick() {
  if (!current && !manual && configured)
    current = run("background").finally(() => {
      current = undefined;
    });
}
