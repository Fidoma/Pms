import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { homepageAdapter } from "./homepage.ts";

const client = new PGlite();
const db = drizzle(client);
const query = { arrival: "2090-04-04", departure: "2090-04-06", guests: 1, quantity: 1 };
beforeAll(async () => {
  await client.exec(`
    CREATE TABLE pms_rooms(id integer, capacity int, archived_at timestamp);
    CREATE TABLE pms_room_rates(room_id integer, occupancy int, unit_price int);
    CREATE TABLE pms_reservations(id integer, status text);
    CREATE TABLE pms_reservation_items(room_id integer, reservation_id integer, arrival_date date, departure_date date, canceled_at timestamp);
    INSERT INTO pms_rooms VALUES (1,2,null),(2,2,null),(3,2,null),(4,2,now()),(5,1,null),(6,3,null);
    INSERT INTO pms_room_rates VALUES (1,1,7100),(1,2,8000),(2,1,6000),(2,2,8200),(3,1,100),(4,1,100),(5,1,9000),(6,3,11100);
    INSERT INTO pms_reservations VALUES (1,'confirmed'),(2,'canceled');
    INSERT INTO pms_reservation_items VALUES
      (1,1,'2090-04-01','2090-04-04',null),(2,1,'2090-04-06','2090-04-10',null),
      (3,1,'2090-04-05','2090-04-07',null),(5,2,'2090-04-03','2090-04-07',null),
      (6,1,'2090-04-04','2090-04-06',now());
  `);
}, 20000);
afterAll(async () => { await client.close(); });

const token = crypto.randomUUID();
const adapter = homepageAdapter(db, token);
function request(patch: Partial<typeof query> = {}, credential = token) {
  const url = new URL("https://example.invalid/api/v1/availability");
  for (const [key, value] of Object.entries({ ...query, ...patch })) url.searchParams.set(key, String(value));
  return new Request(url, { headers: { authorization: "Bearer " + credential } });
}
async function search(patch: Partial<typeof query> = {}) {
  const response = await adapter(request(patch));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json();
}

it("excludes overlaps and archived rooms, allows adjacent and canceled stays", async () => {
  expect(await search()).toEqual([
    { capacity: 2, nightly: [6000, 8000, null] },
    { capacity: 1, nightly: [9000, null, null] },
  ]);
  expect(await search({ guests: 3 })).toEqual([{ capacity: 3, nightly: [null, null, 11100] }]);
});
it("sums distinct rooms for the whole interval and enforces quantity", async () => {
  expect(await search({ quantity: 2 })).toEqual([{ capacity: 2, nightly: [13100, 16200, null] }]);
  expect(await search({ quantity: 3 })).toEqual([]);
});
it("validates the period and scope", async () => {
  for (const patch of [{ arrival: query.departure }, { departure: "2090-04-03" }, { arrival: "2090-02-29" },
    { quantity: 0 }, { guests: 4 }, { departure: "2090-05-10" }]) {
    expect((await adapter(request(patch))).status).toBe(400);
  }
  expect((await adapter(new Request(request().url + "&guests=2", request()))).status).toBe(400);
});
it("rejects missing configuration, other credentials and writes", async () => {
  expect((await homepageAdapter(db, undefined)(request())).status).toBe(503);
  expect((await adapter(request({}, crypto.randomUUID()))).status).toBe(401);
  expect((await adapter(new Request(request().url))).status).toBe(401);
  expect((await adapter(new Request(request(), { method: "POST" }))).status).toBe(405);
});
