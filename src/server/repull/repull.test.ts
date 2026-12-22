import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createHmac, randomUUID } from "node:crypto";
import * as schema from "../schema.ts";

const pg = new PGlite({ extensions: { btree_gist } });
const database = drizzle(pg, { schema });
const guest = randomUUID();
const room = randomUUID();
const hotel = "123";
const secret = "whsec_fixture";
const fixture = { id: "77", account: { provider: "booking", externalAccountId: hotel }, listingId: "5",
  updatedAt: "2027-01-01T10:00:00Z", status: "confirmed", checkIn: "2027-03-01", checkOut: "2027-03-03",
  guestName: "Testgast", occupancy: { total: 2 }, currency: "EUR", totalPrice: "220.00" };
let remote = { ...fixture };
let receive: typeof import("./webhook.ts").receive;
let processNext: typeof import("./sync.ts").processNext;
let enqueue: typeof import("./admin.ts").enqueueImport;
let signature: string;
const api = vi.fn(async (url: string | URL | Request) => {
  const path = new URL(String(url));
  if (path.pathname.endsWith("/reservations")) {
    const more = !path.searchParams.has("cursor");
    return Response.json({ data: [remote], pagination: { hasMore: more, nextCursor: more ? "2" : null } });
  }
  return Response.json(remote);
});

beforeAll(async () => {
  await migrate(database, { migrationsFolder: "drizzle" });
  vi.stubEnv("REPULL_HOTEL_ID", hotel);
  vi.stubEnv("REPULL_API_KEY", "sk_test_fixture");
  vi.stubEnv("REPULL_WEBHOOK_SECRET", secret);
  vi.stubGlobal("fetch", api);
  vi.stubEnv("REPULL_ADMIN_TOKEN", "a".repeat(32));
  // PGlite has one connection. Keep PMS transactions, omit only the outer worker lock.
  vi.doMock("../db.ts", () => ({ schema, db: new Proxy(database, {
    get(target, prop) { return prop === "transaction" ? (fn: (tx: typeof database) => unknown) => fn(database) : Reflect.get(target, prop); },
  }) }));
  vi.doMock("../actor.ts", () => ({ withActor: (_: string, fn: Parameters<typeof database.transaction>[0]) => database.transaction(fn) }));
  vi.doMock("../haben-api.ts", async () => ({
    ...await vi.importActual<typeof import("../haben-api.ts")>("../haben-api.ts"),
    createHabenContact: async () => ({ id: guest }), listHabenContacts: async () => [{ id: guest, name: fixture.guestName, archived: false }],
  }));
  const sync = await import("./sync.ts");
  processNext = sync.processNext;
  vi.doMock("./sync.ts", () => ({ ...sync, drain: vi.fn() }));
  receive = (await import("./webhook.ts")).receive;
  enqueue = (await import("./admin.ts")).enqueueImport;
  signature = (await import("./adapter.ts")).fingerprint!;
  await database.insert(schema.pmsRooms).values({ id: room, number: "101", capacity: 2 });
}, 30000);

beforeEach(async () => {
  await pg.exec("TRUNCATE repull_config, repull_events, pms_reservation_items, pms_reservations CASCADE");
  await database.insert(schema.repullConfig).values({ hotel, mapping: { [room]: "5" }, enabledFor: signature, verified: signature });
  remote = { ...fixture };
  api.mockClear();
});

afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await pg.close(); });

async function send(event = "reservation.created", eventId = randomUUID(), key = secret, age = 0, cancelledIn?: string) {
  const body = JSON.stringify({ event, eventId, account: fixture.account, data: { object: { id: remote.id }, cancelledIn } });
  const t = Math.floor(Date.now() / 1000) - age;
  const mac = createHmac("sha256", key).update(t + "." + body).digest("hex");
  return (await receive(new Request("https://example.test/api/webhooks/repull", { method: "POST", body,
    headers: { "X-Repull-Signature": "t=" + t + ",v1=" + mac } }))).status;
}
async function deliver(event?: string) {
  expect(await send(event)).toBe(200);
  expect(await processNext()).toBe(true);
}
const bookings = () => database.select().from(schema.pmsReservations);
const jobs = () => database.select().from(schema.repullEvents);

it("legt eine Reservierung über einen signierten Webhook an", async () => {
  await deliver();
  expect(await bookings()).toMatchObject([{ externalId: "77", source: 1, roomId: room, status: "confirmed" }]);
  const [item] = await database.select().from(schema.pmsReservationItems);
  expect(item!.description).not.toContain("Booking.com");
});
it("speichert lokale Buchungen ohne Quelle und erlaubt eine manuelle Airbnb-Zuordnung", async () => {
  const { createReservation, updateReservation, reservationInputSchema } = await import("../pms/reservations.ts");
  const input = { contactId: guest, items: [{ roomId: room, occupancy: 2, quantity: 2000, arrivalDate: fixture.checkIn, departureDate: fixture.checkOut }] };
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
  expect((await jobs()).some(j => j.error?.includes("Buchungsnummer"))).toBe(true);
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
  remote.listingId = "88";
  await deliver();
  expect((await jobs())[0]?.error).toContain("Zimmerzuordnung");
});
it("meldet die echte PostgreSQL-Belegungssperre", async () => {
  await deliver();
  remote.id = "78";
  await deliver();
  expect((await jobs()).some(j => j.error?.includes("bereits reserviert"))).toBe(true);
  expect(await bookings()).toHaveLength(1);
});
it("weist ungültige und abgelaufene Signaturen ab", async () => {
  expect(await send(undefined, undefined, "wrong")).toBe(401);
  expect(await send(undefined, undefined, secret, 400)).toBe(401);
  expect(await jobs()).toHaveLength(0);
});
it("holt einen API-Ausfall nach", async () => {
  api.mockRejectedValueOnce(new Error("offline"));
  await deliver();
  expect((await jobs())[0]?.due).toBeTruthy();
  await pg.exec("update repull_events set due=now() - interval '1 minute'");
  await processNext();
  expect(await bookings()).toHaveLength(1);
});
it("liest alle Seiten und importiert wiederholt ohne Dubletten", async () => {
  for (let i = 0; i < 2; i++) {
    await enqueue("2027-01-01");
    await processNext();
  }
  expect(api).toHaveBeenCalledTimes(6);
  expect(await bookings()).toHaveLength(1);
});

it("wartet bei Repull-internem Storno auf die Bestätigung des Kanals", async () => {
  await deliver();
  remote.status = "cancelled";
  await send("reservation.cancelled", undefined, secret, 0, "repull");
  await processNext();
  expect((await bookings())[0]?.status).toBe("confirmed");
  await deliver("reservation.cancelled");
  expect((await bookings())[0]?.status).toBe("canceled");
});

it("akzeptiert einen signierten Ping vor der Aktivierung ohne Buchung", async () => {
  await database.delete(schema.repullConfig);
  expect(await send("repull.ping")).toBe(200);
  expect((await database.select().from(schema.repullConfig))[0]).toMatchObject({ verified: signature, enabledFor: null });
  expect(await send()).toBe(503);
  expect(await jobs()).toHaveLength(0);
});

it("erhält den Gesamtbetrag auch bei nicht teilbaren Centbeträgen", async () => {
  remote.totalPrice = "220.01";
  await deliver();
  const [item] = await database.select().from(schema.pmsReservationItems);
  expect(item!.unitPrice * item!.quantity / 1000).toBe(22001);
});

it("erkennt ausstehende Zimmerzuordnung im Live-Format ohne Hotelabruf", async () => {
  const { manage } = await import("./admin.ts");
  const input = { action: "check" as const, token: "a".repeat(32), mapping: {} };
  const fixUrl = "https://connect.repull.dev/api/repull/v1/connect/resume?test=1";
  const page = (url: string) => Response.json({ data: [
    { ...fixture.account, externalAccountId: "999", status: "active" },
    { ...fixture.account, status: "active", action: { reason: "needs_mapping" }, fixUrl: url },
  ], pagination: { hasMore: false } });
  api.mockResolvedValueOnce(page(fixUrl)).mockResolvedValueOnce(page("https://example.org/"));
  expect(await manage(input)).toMatchObject({ connection: { needsMapping: true, fixUrl }, listings: null });
  expect((await manage(input)).connection?.fixUrl).toBeNull();
  expect(api).toHaveBeenCalledTimes(2);
});

it("beschränkt die Aktivierung auf den Administrator und prüft Hotel und Zimmer", async () => {
  const { manage } = await import("./admin.ts");
  const input = { action: "enable" as const, mapping: { [room]: "5" } };
  await database.update(schema.repullConfig).set({ enabledFor: null });
  await expect(manage({ ...input, token: "wrong" })).rejects.toThrow("Verwaltungsschlüssel");
  api.mockResolvedValueOnce(Response.json([{ provider: "booking", externalAccountId: hotel, status: "active" }]))
     .mockResolvedValueOnce(Response.json({ roomTypes: [{ listingId: "5", unitCount: 1 }] }));
  const result = await manage({ ...input, token: "a".repeat(32) });
  expect(result.enabled).toBe(true);
  expect(JSON.stringify(result)).not.toContain(secret);
  expect(JSON.stringify(result)).not.toContain("sk_test_fixture");
});

it("nutzt bei belegtem Zimmer ein freies Zimmer der gleichen Kategorie", async () => {
  await deliver();
  const second = randomUUID();
  await database.insert(schema.pmsRooms).values({ id: second, number: "102", capacity: 2 });
  await database.update(schema.repullConfig).set({ mapping: { [room]: "5", [second]: "5" } });
  remote.id = "78";
  await deliver();
  expect((await bookings()).map(b => b.roomId).sort()).toEqual([room, second].sort());
});

it("verarbeitet die begrenzte Booking-Auswahl wie reguläre PMS-Buchungen", async () => {
  const { importSandboxBatch } = await import("./sync.ts");
  const selection = { id: fixture.id, version: fixture.updatedAt, roomId: room, euroCents: 21345 };
  const submit = async () => {
    api.mockResolvedValueOnce(Response.json({ data: { workspaceId: "123", isDemo: true } }))
      .mockResolvedValueOnce(Response.json({
        isDemo: true, data: [{ ...remote, account: null, platform: "booking", currency: "USD", occupancy: undefined, guestDetails: 2 }],
        pagination: { hasMore: true, nextCursor: "unused" },
      }, { headers: { "X-Repull-Demo": "true" } }));
    return importSandboxBatch({ workspace: "123", selections: [selection] });
  };
  expect(await submit()).toMatchObject([{ result: "Abgeglichen" }]);
  await submit();
  expect(await bookings()).toHaveLength(1);
  const [item] = await database.select().from(schema.pmsReservationItems);
  expect(item!.unitPrice * item!.quantity / 1000).toBe(21345);
  expect(item!.description).toContain("220.00 USD");
  remote.updatedAt = "2027-01-03T10:00:00Z";
  remote.checkOut = "2027-03-05";
  await expect(submit()).rejects.toThrow("erneut abrufen");
  selection.version = remote.updatedAt;
  await submit();
  expect((await bookings())[0]?.departureDate).toBe(remote.checkOut);
  remote.status = "cancelled";
  await submit();
  expect((await bookings())[0]?.status).toBe("canceled");
});
