import { db, schema } from "../db.ts";
import { active, drain, settings } from "./sync.ts";
import { envelope, fingerprint, hotel, signed, webhookConfigured } from "./adapter.ts";

export async function receive(request: Request) {
  const reply = (status: number) => new Response(null, { status });
  if (!fingerprint || !webhookConfigured) return reply(503);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  if (!reader) return reply(400);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1048576) { await reader.cancel(); return reply(413); }
    chunks.push(value);
  }
  const raw = Buffer.concat(chunks);
  if (!signed(raw, request.headers.get("x-repull-signature") ?? "")) return reply(401);
  let body;
  try { body = JSON.parse(raw.toString("utf8")); } catch { return reply(400); }
  try {
    if (body?.event === "repull.ping") {
      const table = schema.repullConfig;
      await db.insert(table).values({ hotel, verified: fingerprint }).onConflictDoUpdate({ target: table.hotel, set: { verified: fingerprint } });
      return reply(200);
    }
    const result = envelope.safeParse(body);
    if (!result.success) return reply(400);
    const { event, eventId, account, data } = result.data;
    if (account.provider !== "booking" || account.externalAccountId !== hotel) return reply(204);
    if (!active(await settings())) return reply(503);
    const kind = event === "reservation.cancelled" && data.cancelledIn === "repull" ? "repull-only" : event;
    await db.insert(schema.repullEvents).values({ hotel, eventId, kind, remoteId: data.object.id }).onConflictDoNothing();
    void drain();
    return reply(200);
  } catch { return reply(503); }
}
