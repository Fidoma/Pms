import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import * as schema from "../schema.ts";

const pg = new PGlite({ extensions: { btree_gist } });
const database = drizzle(pg, { schema });
const token = crypto.randomUUID();
const guest = crypto.randomUUID();
const create = vi.fn(async () => ({ id: guest }));
let book: typeof import("./homepage-booking.ts").homepageBooking;
const input = {
  arrival: "2090-05-01",
  departure: "2090-05-03",
  quantity: 1,
  requestId: crypto.randomUUID(),
  contact: {
    name: "Erika Beispiel",
    email: "erika@example.org",
    street: "Beispielweg 5",
    city: "Musterort",
    country: "DE",
    postalCode: "12345",
    phone: "",
  },
  rooms: [
    { capacity: 1, guests: 1, expectedCents: 12000 },
    { capacity: 3, guests: 2, expectedCents: 16000 },
  ],
};
const send = (changes: Partial<typeof input> = {}, key = token) =>
  book(
    new Request("https://example.invalid/api/v1/homepage-bookings", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify({ ...input, ...changes }),
    }),
    token,
  );

beforeAll(async () => {
  vi.stubEnv("PAYPAL_MODE", "");
  vi.stubEnv("MAIL_HOST", "");
  await migrate(database, { migrationsFolder: "drizzle" });
  vi.doMock("../db.ts", () => ({ db: database, schema }));
  vi.doMock("../haben-api.ts", async () => ({
    ...(await vi.importActual<typeof import("../haben-api.ts")>("../haben-api.ts")),
    listHabenContacts: async () => [],
    createHabenContact: create,
  }));
  book = (await import("./homepage-booking.ts")).homepageBooking;
  for (const [capacity, occupancy, unitPrice] of [
    [1, 1, 6000],
    [3, 2, 8000],
  ] as const) {
    const [room] = await database
      .insert(schema.pmsRooms)
      .values({ number: String(capacity), capacity })
      .returning();
    await database.insert(schema.pmsRoomRates).values({ roomId: room!.id, occupancy, unitPrice });
  }
}, 30000);
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await pg.close();
});
it("rejects unauthorized writes, invalid and stale offers before creating a contact", async () => {
  expect((await send({}, crypto.randomUUID())).status).toBe(401);
  expect((await send({ departure: input.arrival })).status).toBe(400);
  expect((await send({ rooms: [input.rooms[0]!, input.rooms[0]!] })).status).toBe(400);
  expect((await send({ quantity: 2 })).status).toBe(409);
  expect((await send({ rooms: [input.rooms[0]!, { ...input.rooms[1]!, expectedCents: 1 }] })).status).toBe(409);
  expect(await database.select().from(schema.pmsReservations)).toHaveLength(0);
  expect(create).not.toHaveBeenCalled();
});
it("books all categories once and returns the original PMS reference for a retry", async () => {
  const [a, b] = await Promise.all([send(), send()]);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  const receipt = await a.json();
  expect(receipt).toEqual({ number: expect.stringMatching(/^PMS-/), totalCents: 28000, mailStatus: "unavailable" });
  expect(await b.json()).toEqual(receipt);
  expect(create).toHaveBeenCalledTimes(1);
  expect(await database.select().from(schema.pmsReservations)).toMatchObject([{ externalSource: "homepage", contactId: guest }]);
  expect(await database.select().from(schema.pmsReservationItems)).toHaveLength(2);
  expect((await send({ rooms: [input.rooms[0]!] })).status).toBe(409);
  expect((await send({ requestId: crypto.randomUUID() })).status).toBe(409);
});
it("accepts adjacent stays but only one of two competing requests", async () => {
  const adjacent = () => send({ arrival: input.departure, departure: "2090-05-05", requestId: crypto.randomUUID() });
  const results = await Promise.all([adjacent(), adjacent()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const saved = await database.select().from(schema.pmsReservations);
  expect(new Set(saved.map((r) => r.bookingNumber)).size).toBe(2);
});

it("commits first, retries failed mail once due, and never needs payment to confirm", async () => {
  vi.stubEnv("MAIL_HOST", "smtp.example.invalid");
  vi.stubEnv("MAIL_USERNAME", "hotel@example.invalid");
  vi.stubEnv("MAIL_PASSWORD", crypto.randomUUID());
  vi.stubEnv("MAIL_PORT", "587");
  const { deliverConfirmations } = await import("./confirmation-mail.ts");
  const changes = { arrival: "2090-06-01", departure: "2090-06-03", requestId: crypto.randomUUID() };
  const receipt = await (await send(changes)).json();
  expect(receipt.mailStatus).toBe("queued");
  expect(receipt.paypalKey).toBeUndefined();
  const fail = vi.fn(async () => {
    throw new Error("offline");
  });
  await deliverConfirmations(fail);
  expect(fail).toHaveBeenCalledTimes(1);
  expect(await (await send(changes)).json()).toEqual(receipt);
  const [reservation] = await database
    .select()
    .from(schema.pmsReservations)
    .where(eq(schema.pmsReservations.bookingNumber, receipt.number));
  expect(reservation?.status).toBe("confirmed");
  await database
    .update(schema.homepageOrders)
    .set({ nextMailAt: new Date(0) })
    .where(eq(schema.homepageOrders.reservationId, reservation!.id));
  const mail = vi.fn(async (_message: { body: string; to: string }) => {});
  await Promise.all([deliverConfirmations(mail), deliverConfirmations(mail)]);
  expect(mail).toHaveBeenCalledTimes(1);
  expect(mail.mock.calls[0]![0].to).toBe(input.contact.email);
  expect(mail.mock.calls[0]![0].body).toContain(receipt.number);
  expect(mail.mock.calls[0]![0].body).toContain("280,00");
  expect((await (await send(changes)).json()).mailStatus).toBe("sent");
  vi.stubEnv("MAIL_HOST", "");
});
it.each(["sandbox", "live"])("checks PayPal amount and records one capture in %s mode with mocked HTTP", async (mode) => {
  const live = mode === "live";
  vi.stubEnv("PAYPAL_MODE", mode);
  vi.stubEnv("PAYPAL_CLIENT_ID", crypto.randomUUID());
  vi.stubEnv("PAYPAL_CLIENT_SECRET", crypto.randomUUID());
  vi.stubEnv("HOTEL_PUBLIC_URL", "https://hotel.example.org");
  const { paypalRequest } = await import("./paypal.ts");
  const network = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", network);
  const receipt = await (
    await send({
      arrival: live ? "2090-08-01" : "2090-07-01",
      departure: live ? "2090-08-03" : "2090-07-03",
      requestId: crypto.randomUUID(),
    })
  ).json();
  const key = receipt.paypalKey;
  expect(key).toBeTruthy();
  expect(network).not.toHaveBeenCalled();
  const [row] = await database.select().from(schema.homepageOrders).where(eq(schema.homepageOrders.checkoutKey, key));
  expect(row?.paidAt).toBeNull();
  const orderId = live ? "EXAMPLEORDER2" : "EXAMPLEORDER1";
  const request = (body: object) =>
    paypalRequest(
      new Request("https://example.invalid", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify({ key, ...body }),
      }),
      token,
    );
  const login = () => network.mockResolvedValueOnce(Response.json({ access_token: crypto.randomUUID() }));
  const amount = { currency_code: "EUR", value: "280.00" };
  const unit = { reference_id: row!.reservationId, amount };
  const order = { id: orderId, status: "APPROVED", purchase_units: [unit] };
  login().mockResolvedValueOnce(
    Response.json({
      ...order,
      status: "PAYER_ACTION_REQUIRED",
      links: [
        { rel: "payer-action", href: live ? "https://www.paypal.com/checkoutnow" : "https://www.sandbox.paypal.com/checkoutnow" },
      ],
    }),
  );
  expect((await (await request({ action: "start" })).json()).status).toBe("redirect");
  expect(JSON.parse(String(network.mock.calls[1]![1]?.body)).purchase_units[0].amount).toEqual(amount);
  const capture = { action: "capture", orderId };
  expect((await request({ ...capture, orderId: "WRONGID" })).status).toBe(503);
  for (const wrong of [
    { ...unit, reference_id: crypto.randomUUID() },
    { ...unit, amount: { ...amount, value: "0.01" } },
    { ...unit, amount: { ...amount, currency_code: "USD" } },
  ]) {
    login().mockResolvedValueOnce(Response.json({ ...order, purchase_units: [wrong] }));
    expect((await request(capture)).status).toBe(503);
  }
  const done = {
    ...order,
    status: "COMPLETED",
    purchase_units: [{ ...unit, payments: { captures: [{ id: "CAPTURE123", amount, status: "COMPLETED" }] } }],
  };
  login()
    .mockResolvedValueOnce(Response.json(order))
    .mockResolvedValueOnce(Response.json(done))
    .mockResolvedValueOnce(Response.json(done));
  expect(await (await request(capture)).json()).toEqual({ status: live ? "paid" : "sandbox" });
  expect(await (await request(capture)).json()).toEqual({ status: live ? "paid" : "sandbox" });
  expect(network.mock.calls.filter(([url]) => String(url).endsWith("/capture"))).toHaveLength(1);
  const [paid] = await database.select().from(schema.homepageOrders).where(eq(schema.homepageOrders.checkoutKey, key));
  expect(paid?.paypalCapture).toBe(live ? "CAPTURE123" : "sandbox:CAPTURE123");
  expect(Boolean(paid?.paidAt)).toBe(live);
});
