import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { randomUUID } from "node:crypto";
import * as schema from "../schema.ts";

const pg = new PGlite({ extensions: { btree_gist } });
const database = drizzle(pg, { schema });
const guest = randomUUID();
const room = randomUUID();
const hotel = "123";
const scope = { hotel, listing: "5" };
const fixture = {
  ...scope,
  id: "77",
  updatedAt: "2027-01-01T10:00:00Z",
  status: "confirmed",
  checkIn: "2027-03-01",
  checkOut: "2027-03-03",
  name: "Testgast",
  occupancy: 2,
  currency: "EUR",
  price: "220.00",
};
let remote = { ...fixture };
let service: typeof import("./service.ts");
let processNext: () => Promise<boolean>;
const token = "t".repeat(48);
const endpoint = "http://channel-manager:3030/api/pms";
const api = vi.fn(async (url: string, init: RequestInit) => {
  expect(url).toBe(endpoint);
  expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + token);
  const input = JSON.parse(String(init.body));
  if (input.action === "poll") return Response.json({ ...scope, units: 1, name: "Standard", events: [] });
  if (input.action === "sync" || input.action === "status") return Response.json({ ids: ["77", "77"], webhook: false });
  if (input.action === "ack" || input.action === "inventory") return Response.json({ ok: true });
  return Response.json(remote);
});

beforeAll(async () => {
  await migrate(database, { migrationsFolder: "drizzle" });
  vi.stubEnv("CHANNEL_MANAGER_URL", endpoint);
  vi.stubEnv("CHANNEL_MANAGER_TOKEN", token);
  vi.stubGlobal("fetch", api);
  // PGlite has one connection. Keep PMS transactions, omit only the outer worker lock.
  vi.doMock("../db.ts", () => ({
    schema,
    db: new Proxy(database, {
      get(target, prop) {
        return prop === "transaction"
          ? (fn: (tx: typeof database) => unknown) => fn(database)
          : Reflect.get(target, prop);
      },
    }),
  }));
  vi.doMock("../actor.ts", () => ({
    withActor: (_: string, fn: Parameters<typeof database.transaction>[0]) => database.transaction(fn),
  }));
  vi.doMock("../haben-api.ts", async () => ({
    ...(await vi.importActual<typeof import("../haben-api.ts")>("../haben-api.ts")),
    createHabenContact: async () => ({ id: guest }),
    listHabenContacts: async () => [{ id: guest, name: fixture.name, archived: false }],
  }));
  const sync = await import("./sync.ts");
  processNext = () => sync.processNext(scope);
  service = await import("./service.ts");
}, 30000);

beforeEach(async () => {
  await pg.exec("TRUNCATE repull_config, repull_events, pms_reservation_items, pms_reservations, pms_rooms CASCADE");
  await database.insert(schema.pmsRooms).values({ id: room, number: "101", capacity: 2 });
  await database.insert(schema.channelConfig).values({ hotel, mapping: { [room]: "5" } });
  remote = { ...fixture };
  api.mockClear();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await pg.close();
});

async function send(
  kind:
    "reservation.created" | "reservation.updated" | "reservation.cancelled" | "internal-cancel" = "reservation.created",
  eventId = randomUUID(),
) {
  await service.ingest({ ...scope, units: 1, name: "Standard", events: [{ kind, eventId, remoteId: remote.id }] });
}
async function deliver(event?: Parameters<typeof send>[0]) {
  await send(event);
  expect(await processNext()).toBe(true);
}
const bookings = () => database.select().from(schema.pmsReservations);
const jobs = () => database.select().from(schema.channelEvents);

it("legt eine Reservierung über den Channel Manager an", async () => {
  await deliver();
  expect(await bookings()).toMatchObject([{ externalId: "77", source: 1, roomId: room, status: "confirmed" }]);
  const [item] = await database.select().from(schema.pmsReservationItems);
  expect(item!.description).not.toContain("Booking.com");
});
it("speichert lokale Buchungen ohne Quelle und erlaubt eine manuelle Airbnb-Zuordnung", async () => {
  const { createReservation, updateReservation, reservationInputSchema } = await import("../pms/reservations.ts");
  const input = {
    contactId: guest,
    items: [
      { roomId: room, occupancy: 2, quantity: 2000, arrivalDate: fixture.checkIn, departureDate: fixture.checkOut },
    ],
  };
  const created = await createReservation("local", input);
  expect(created.source).toBeNull();
  expect(created.bookingNumber).toMatch(/^PMS-/);
  await updateReservation("local", created.id, { ...input, source: 2, bookingNumber: "HMABC123" });
  expect((await bookings())[0]?.bookingNumber).toBe("HMABC123");
  expect((await bookings())[0]?.source).toBe(2);
  expect(reservationInputSchema.safeParse({ ...input, source: 99 }).success).toBe(false);
});
it("übernimmt den Bestätigungscode ohne den lokalen Zähler zu erhöhen", async () => {
  const [before] = await database.select().from(schema.pmsSettings);
  Object.assign(remote, { confirmationCode: "0012345678" });
  await deliver();
  expect(await bookings()).toMatchObject([{ bookingNumber: "0012345678", externalId: "77" }]);
  const [item] = await database.select().from(schema.pmsReservationItems);
  expect(item!.description).not.toContain("0012345678");
  const [after] = await database.select().from(schema.pmsSettings);
  expect(after?.bookingNumberCounter).toBe(before?.bookingNumberCounter);
  remote.id = "78";
  remote.checkIn = "2027-04-01";
  remote.checkOut = "2027-04-03";
  await deliver();
  expect((await jobs()).some((j) => j.error?.includes("Buchungsnummer"))).toBe(true);
  expect(await bookings()).toHaveLength(1);
});

it("ändert den Zeitraum", async () => {
  await deliver();
  remote.checkOut = "2027-03-05";
  remote.updatedAt = "2027-01-02T10:00:00Z";
  await deliver("reservation.updated");
  expect(await bookings()).toMatchObject([{ departureDate: remote.checkOut, source: 1 }]);
});
it("storniert und gibt die Position frei", async () => {
  await deliver();
  remote.status = "cancelled";
  await deliver("reservation.cancelled");
  expect((await bookings())[0]?.status).toBe("canceled");
  expect((await database.select().from(schema.pmsReservationItems))[0]?.canceledAt).toBeTruthy();
});
it("dedupliziert denselben Webhook", async () => {
  const id = randomUUID();
  await send(undefined, id);
  await send(undefined, id);
  await processNext();
  expect(await jobs()).toHaveLength(1);
  expect(await bookings()).toHaveLength(1);
});
it("verwirft ältere Stände", async () => {
  await deliver("reservation.updated");
  remote.updatedAt = "2026-12-01T10:00:00Z";
  remote.checkOut = "2027-03-08";
  await deliver();
  expect((await bookings())[0]?.departureDate).toBe(fixture.checkOut);
});
it("meldet fehlende Zuordnung", async () => {
  remote.listing = "88";
  await deliver();
  expect((await jobs())[0]?.error).toContain("Zimmerzuordnung");
});
it("meldet die echte PostgreSQL-Belegungssperre", async () => {
  await deliver();
  remote.id = "78";
  await deliver();
  expect((await jobs()).some((j) => j.error?.includes("bereits reserviert"))).toBe(true);
  expect(await bookings()).toHaveLength(1);
});
it("meldet ein abgelehntes Token ohne es an den Browser zurückzugeben", async () => {
  api.mockResolvedValueOnce(new Response(null, { status: 401 }));
  const state = await service.status();
  expect(state.ok).toBe(false);
  expect(state.detail).toContain("Zugriffstoken");
  expect(JSON.stringify(state)).not.toContain(token);
});
it("holt einen API-Ausfall nach", async () => {
  await send();
  api.mockRejectedValueOnce(new Error("offline"));
  await processNext();
  expect((await jobs())[0]?.due).toBeTruthy();
  await pg.exec("update repull_events set due=now() - interval '1 minute'");
  await processNext();
  expect(await bookings()).toHaveLength(1);
});
it("synchronisiert wiederholt über die interne Schnittstelle ohne Dubletten", async () => {
  expect((await service.synchronize()).ok).toBe(true);
  expect((await service.synchronize()).ok).toBe(true);
  expect(await bookings()).toHaveLength(1);
  expect(await jobs()).toHaveLength(2);
  expect(await service.occupiedNights(scope, [room], "2027-01-01")).toEqual({});
});

it("wartet bei internem Storno auf die Bestätigung des Kanals", async () => {
  await deliver();
  remote.status = "cancelled";
  await send("internal-cancel");
  await processNext();
  expect((await bookings())[0]?.status).toBe("confirmed");
  await deliver("reservation.cancelled");
  expect((await bookings())[0]?.status).toBe("canceled");
});

it("erhält den Gesamtbetrag auch bei nicht teilbaren Centbeträgen", async () => {
  remote.price = "220.01";
  await deliver();
  const [item] = await database.select().from(schema.pmsReservationItems);
  expect((item!.unitPrice * item!.quantity) / 1000).toBe(22001);
});

it("weist eine falsche Hotelzuordnung ab", async () => {
  remote.hotel = "999";
  await deliver();
  expect(await bookings()).toHaveLength(0);
  expect((await jobs())[0]?.error).toContain("Hotelzuordnung");
});
it("bestätigt erst nach dem Speichern und dedupliziert nach einem Verbindungsabbruch", async () => {
  const eventId = randomUUID();
  api.mockRejectedValueOnce(new Error("offline"));
  await expect(send(undefined, eventId)).rejects.toThrow();
  expect(await jobs()).toHaveLength(1);
  await send(undefined, eventId);
  expect(await jobs()).toHaveLength(1);
});
it("zählt lokale Nächte ohne Abreisetag und ignoriert Stornos", async () => {
  const { createReservation, cancelReservation } = await import("../pms/reservations.ts");
  const item = {
    roomId: room,
    occupancy: 1,
    quantity: 2000,
    arrivalDate: fixture.checkIn,
    departureDate: fixture.checkOut,
  };
  const created = await createReservation("local", { contactId: guest, items: [item] });
  expect(await service.occupiedNights(scope, [room], "2027-01-01")).toEqual({ "2027-03-01": 1, "2027-03-02": 1 });
  await cancelReservation("local", created.id);
  expect(await service.occupiedNights(scope, [room], "2027-01-01")).toEqual({});
});

it("nutzt bei belegtem Zimmer ein freies Zimmer der gleichen Kategorie", async () => {
  await deliver();
  const second = randomUUID();
  await database.insert(schema.pmsRooms).values({ id: second, number: "102", capacity: 2 });
  await database.update(schema.channelConfig).set({ mapping: { [room]: "5", [second]: "5" } });
  remote.id = "78";
  await service.ingest({
    ...scope,
    units: 2,
    name: "Standard",
    events: [{ eventId: randomUUID(), kind: "reservation.created", remoteId: remote.id }],
  });
  await processNext();
  expect((await bookings()).map((b) => b.roomId).sort()).toEqual([room, second].sort());
});

it("speichert drei von zwanzig Zimmern und respektiert sie beim Abruf und bei der Belegung", async () => {
  const { savePmsSettings } = await import("../pms/settings.ts");
  const { createReservation } = await import("../pms/reservations.ts");
  const extra = Array.from({ length: 19 }, (_, i) => ({ id: randomUUID(), number: String(201 + i), capacity: 2 }));
  await database.insert(schema.pmsRooms).values(extra);
  const picked = [extra[2]!.id, extra[8]!.id, extra[17]!.id];
  const feed = { ...scope, units: 3, name: "Standard", events: [] };
  const save = (roomIds: string[]) => {
    api.mockResolvedValueOnce(Response.json(feed));
    return savePmsSettings("local", {
      defaultArticleId: null,
      dateFormat: "DD.MM.YYYY",
      scrollDays: 0,
      bookingNumberFormat: "PMS-yyyy-0001",
      channelRooms: { ...scope, roomIds },
    });
  };
  await expect(save(picked.slice(1))).rejects.toThrow("genau 3");
  await expect(save([...picked, room])).rejects.toThrow("genau 3");
  await expect(save([room, room, room])).rejects.toThrow("genau 3");
  await expect(save([room, picked[0]!, randomUUID()])).rejects.toThrow("fehlt");
  await save(picked);
  await database.update(schema.pmsRooms).set({ number: "301" }).where(eq(schema.pmsRooms.id, picked[0]!));
  const mapped = await service.ingest(feed);
  expect(mapped.sort()).toEqual([...picked].sort());
  await createReservation("local", {
    contactId: guest,
    items: [room, picked[0]!].map((roomId) => ({
      roomId,
      occupancy: 1,
      quantity: 2000,
      arrivalDate: fixture.checkIn,
      departureDate: fixture.checkOut,
    })),
  });
  expect(await service.occupiedNights(scope, mapped, "2027-01-01")).toEqual({ "2027-03-01": 1, "2027-03-02": 1 });
  await service.ingest({
    ...feed,
    events: [{ kind: "reservation.created", remoteId: fixture.id, eventId: randomUUID() }],
  });
  await processNext();
  expect(picked.slice(1)).toContain((await bookings()).find((b) => b.externalId === fixture.id)?.roomId);
  await database.update(schema.pmsRooms).set({ archivedAt: new Date() }).where(eq(schema.pmsRooms.id, picked[2]!));
  await expect(save(picked)).rejects.toThrow("archiviert");
  await expect(service.ingest(feed)).rejects.toThrow("archiviert");
});

it("sperrt Booking.com-Zimmer für die Homepage bis zur Stornierung, ohne sie doppelt zu melden", async () => {
  const { homepageAdapter } = await import("./homepage.ts");
  const homepageToken = randomUUID();
  const availability = homepageAdapter(database, homepageToken);
  const arrival = "2090-03-01";
  const departure = "2090-03-03";
  const request = new Request(`https://example.invalid/api/v1/availability?arrival=${arrival}&departure=${departure}&guests=2&quantity=1`, {
    headers: { authorization: "Bearer " + homepageToken },
  });
  const offers = async () => (await availability(request)).json();
  await database.insert(schema.pmsRoomRates).values({ roomId: room, occupancy: 2, unitPrice: 8800 });
  const free = [{ capacity: 2, nightly: [null, 8800, null] }];
  expect(await offers()).toEqual(free);
  expect(api).not.toHaveBeenCalled();
  Object.assign(remote, { checkIn: arrival, checkOut: departure });
  await deliver();
  expect(await offers()).toEqual([]);
  expect(await service.occupiedNights(scope, [room], arrival)).toEqual({});
  remote.status = "cancelled";
  await deliver("reservation.cancelled");
  expect(await offers()).toEqual(free);
});
