import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db.ts";
import { availableRoomRates } from "../pms/availability.ts";

const availabilityQuery = z.strictObject({
  arrival: z.iso.date(),
  departure: z.iso.date(),
  guests: z.coerce.number().int().min(1).max(3),
  quantity: z.coerce.number().int().min(1).max(3),
}).refine(({ arrival, departure }) =>
  arrival >= new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()) &&
  arrival < departure && Date.parse(departure) - Date.parse(arrival) <= 30 * 86400000
);

export const headers = { "Cache-Control": "private, no-store" };
const error = (status: number) => new Response(null, { status, headers });

export function checkHomepageToken(request: Request, token: string | undefined) {
  if (!token || token.length < 32) return error(503);
  const expected = Buffer.from("Bearer " + token);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return error(401);
}

/** Incoming availability requests use all PMS sources, including imported Booking.com stays. */
export function homepageAdapter(db: Pick<Db, "select">, token: string | undefined) {
  return async function availability(request: Request) {
    if (request.method !== "GET") return error(405);
    const denied = checkHomepageToken(request, token);
    if (denied) return denied;

    const params = new URL(request.url).searchParams;
    if (params.size !== 4) return error(400);
    const input = availabilityQuery.safeParse(Object.fromEntries(params));
    if (!input.success) return error(400);

    const { arrival, departure, guests, quantity } = input.data;
    try {
      const rates = await availableRoomRates(db, arrival, departure);
      // One rate per physical room and occupancy, ordered by price.
      const offers = [1, 2, 3].flatMap(capacity => {
        const nightly = [1, 2, 3].map(occupancy => {
          if (occupancy > capacity) return null;
          const matches = rates.filter(rate => rate.capacity === capacity && rate.occupancy === occupancy);
          if (matches.length < quantity) return null;
          return matches.slice(0, quantity).reduce((sum, rate) => sum + rate.price, 0);
        });
        return nightly[guests - 1] ? [{ capacity, nightly }] : [];
      });
      offers.sort((a, b) => a.nightly[guests - 1]! - b.nightly[guests - 1]!);
      return Response.json(offers, { headers });
    } catch {
      return error(503);
    }
  };
}
