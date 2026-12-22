import { Repull } from "@repull/sdk";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { UserError } from "../errors.ts";

export const hotel = process.env.REPULL_HOTEL_ID?.trim() || "";
const key = process.env.REPULL_API_KEY;
const secret = process.env.REPULL_WEBHOOK_SECRET;
export const configured = Boolean(key);
export const fingerprint = secret && key && /^\d+$/.test(hotel)
  ? createHash("sha256").update(JSON.stringify([hotel, key, secret])).digest("hex") : null;

export function sdk() {
  if (!key) throw new UserError("REPULL_API_KEY fehlt.");
  return new Repull({ apiKey: key, maxRetries: 0,
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(12000), redirect: "error" }) });
}

export async function bookingConnection() {
  // SDK 0.2.107 declares an array, but live workspaces return a page.
  const response: unknown = await sdk().connect.list();
  const connections = z.array(z.object({
    provider: z.string(), status: z.string(), externalAccountId: z.union([z.string(), z.number()]).nullish(),
    action: z.object({ reason: z.string().nullish() }).nullish(), fixUrl: z.string().nullish(),
  })).parse(Array.isArray(response) ? response : z.object({ data: z.array(z.unknown()) }).parse(response).data);
  const connection = connections.find(c => c.provider === "booking" && String(c.externalAccountId) === hotel && c.status === "active");
  if (!connection) throw new UserError("Keine aktive Booking.com-Verbindung für diese Hotel-ID.");
  const needsMapping = connection.action?.reason === "needs_mapping";
  const url = needsMapping && connection.fixUrl ? URL.parse(connection.fixUrl) : null;
  const fixUrl = url?.origin === "https://connect.repull.dev" && url.pathname === "/api/repull/v1/connect/resume"
    && !url.username && !url.password ? url.href : null;
  return { needsMapping, fixUrl };
}

export async function connectUrl(redirectUrl: string) {
  const session = await sdk().connect.booking.create({ redirectUrl });
  const url = new URL(session.url);
  if (url.origin !== "https://connect.repull.dev") throw new UserError("Unbekannte Connect-Adresse.");
  return url.href;
}

export const identifier = z.union([z.string().regex(/^[\w.-]{1,128}$/), z.number().int().positive()]).transform(String);
export const envelope = z.object({
  event: z.enum(["reservation.created", "reservation.updated", "reservation.cancelled"]),
  eventId: z.uuid(),
  account: z.object({ provider: z.string(), externalAccountId: identifier }),
  data: z.object({ object: z.object({ id: identifier }), cancelledIn: z.enum(["repull", "channel"]).optional() }),
});

export function signed(raw: Uint8Array, header: string) {
  const match = /^t=(\d{10}),v1=([a-f0-9]{64})$/i.exec(header);
  if (!secret || !match || Math.abs(Date.now() / 1000 - Number(match[1])) > 300) return false;
  const digest = createHmac("sha256", secret).update(match[1] + ".").update(raw).digest();
  return timingSafeEqual(digest, Buffer.from(match[2]!, "hex"));
}

export async function* upcoming(today: string) {
  const api = sdk();
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (;;) {
    const page = await api.reservations.list({ account: "booking:" + hotel, limit: 50, cursor, check_out_after: today });
    for (const row of page.data) {
      if (row.checkOut > today) yield identifier.parse(row.id);
    }
    if (!page.pagination.hasMore) return;
    cursor = page.pagination.nextCursor ?? undefined;
    if (!cursor || seen.has(cursor)) throw new UserError("Ungültige Repull-Paginierung.");
    seen.add(cursor);
  }
}
