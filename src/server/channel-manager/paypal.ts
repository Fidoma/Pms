import { and, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db.ts";
import { homepageOrders as orders, pmsReservations as stays } from "../schema.ts";
import { checkHomepageToken, headers } from "./homepage.ts";

export function paypalSettings() {
  const { PAYPAL_CLIENT_ID: client, PAYPAL_CLIENT_SECRET: secret, PAYPAL_MODE: mode, HOTEL_PUBLIC_URL: site } = process.env;
  if (!client || !secret || !site || !["live", "sandbox"].includes(mode ?? "") || !URL.canParse(site)) return null;
  const url = new URL(site);
  if (
    url.protocol !== "https:" &&
    !(mode === "sandbox" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
  )
    return null;
  return {
    client,
    secret,
    origin: url.origin,
    live: mode === "live",
    api: mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com",
  };
}

const id = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/);
const amount = z.object({ currency_code: z.literal("EUR"), value: z.string() });
const orderSchema = z.object({
  id,
  status: z.string(),
  links: z.array(z.object({ rel: z.string(), href: z.string() })).optional(),
  purchase_units: z
    .array(
      z.object({
        reference_id: z.string(),
        amount,
        payments: z.object({ captures: z.array(z.object({ id, status: z.string(), amount })) }).optional(),
      }),
    )
    .length(1),
});
type Order = typeof orders.$inferSelect;
const asEuro = (cents: number) => Math.floor(cents / 100) + "." + String(cents % 100).padStart(2, "0");

async function provider() {
  const settings = paypalSettings();
  if (!settings) throw new Error("PayPal deaktiviert");
  const { api, client, secret, origin, live } = settings;
  const login = await fetch(api + "/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(client + ":" + secret).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!login.ok) throw new Error("PayPal nicht erreichbar");
  const token = z.object({ access_token: z.string().min(1) }).parse(await login.json());
  async function call(path: string, body?: object, key?: string) {
    const response = await fetch(api + "/v2/checkout/orders" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token.access_token,
        "Content-Type": "application/json",
        Prefer: "return=representation",
        ...(key ? { "PayPal-Request-Id": key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("PayPal-Auftrag nicht bestätigt");
    return response.json();
  }
  return { call, origin, live };
}

function verify(raw: unknown, row: Order) {
  const order = orderSchema.parse(raw);
  const unit = order.purchase_units[0]!;
  if (
    (row.paypalOrder && row.paypalOrder !== order.id) ||
    unit.reference_id !== row.reservationId ||
    unit.amount.value !== asEuro(row.totalCents)
  )
    throw new Error("Abweichende PayPal-Bestellung");
  return order;
}

async function settle(row: Order, order: z.infer<typeof orderSchema>, live: boolean) {
  const captures = order.purchase_units[0]!.payments?.captures;
  const capture = captures?.[0];
  if (
    order.status !== "COMPLETED" ||
    captures?.length !== 1 ||
    capture?.status !== "COMPLETED" ||
    capture.amount.value !== asEuro(row.totalCents)
  )
    return { status: "pending" } as const;
  await db
    .update(orders)
    .set({ paypalCapture: live ? capture.id : "sandbox:" + capture.id, paidAt: live ? new Date() : null })
    .where(and(eq(orders.reservationId, row.reservationId), eq(orders.paypalOrder, order.id), isNull(orders.paidAt)));
  return { status: live ? "paid" : "sandbox" } as const;
}

const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), key: z.uuid() }),
  z.strictObject({ action: z.literal("capture"), key: z.uuid(), orderId: id }),
]);

async function pay(input: z.infer<typeof action>) {
  const [detail] = await db
    .select({ row: orders, stay: stays })
    .from(orders)
    .innerJoin(stays, eq(stays.id, orders.reservationId))
    .where(eq(orders.checkoutKey, input.key));
  if (!detail) throw new Error("Unbekannte Bestellung");
  const { row, stay } = detail;
  if (input.action === "capture" && input.orderId !== row.paypalOrder) throw new Error("Falsche Bestellung");
  if (row.paidAt) return { status: "paid" };
  if (row.paypalCapture?.startsWith("sandbox:")) return { status: "sandbox" };
  if (
    stay.status !== "confirmed" ||
    stay.invoiceId ||
    stay.updatedAt > row.createdAt ||
    Date.now() - row.createdAt.getTime() > 3 * 3600000
  )
    return { status: row.captureStartedAt ? "pending" : "unavailable" };
  const { call, origin, live } = await provider();
  const raw = row.paypalOrder
    ? await call("/" + row.paypalOrder)
    : await call(
        "",
        {
          intent: "CAPTURE",
          purchase_units: [
            {
              reference_id: row.reservationId,
              description: "Hotel Rosenbach · Aufenthalt",
              amount: { currency_code: "EUR", value: asEuro(row.totalCents) },
            },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                shipping_preference: "NO_SHIPPING",
                user_action: "PAY_NOW",
                locale: "de-DE",
                return_url: origin + "/zahlung?result=return",
                cancel_url: origin + "/zahlung?result=cancel",
              },
            },
          },
        },
        row.reservationId,
      );
  // PayPal may return only the approval links at creation. Verify the full order before capture.
  const created = z.object({ id, links: orderSchema.shape.links }).parse(raw);
  const order = verify(!row.paypalOrder && !("purchase_units" in raw) ? await call("/" + created.id) : raw, row);
  if (order.id !== created.id) throw new Error("Unbekannte PayPal-Bestellung");
  if (!row.paypalOrder) {
    await db
      .update(orders)
      .set({ paypalOrder: order.id })
      .where(and(eq(orders.reservationId, row.reservationId), isNull(orders.paypalOrder)));
  }
  if (order.status === "COMPLETED") return settle(row, order, live);
  if (row.captureStartedAt) return { status: "pending" };
  if (input.action === "start") {
    const link = (created.links ?? order.links)?.find((l) => l.rel === "payer-action" || l.rel === "approve");
    if (!link || new URL(link.href).origin !== (live ? "https://www.paypal.com" : "https://www.sandbox.paypal.com"))
      throw new Error("Kein PayPal-Link");
    return { status: "redirect", url: link.href, orderId: order.id };
  }
  if (order.status !== "APPROVED") return { status: "unavailable" };
  // Persist the attempt before capture, so even a timeout can be reconciled via GET.
  const claimed = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(stays).where(eq(stays.id, row.reservationId)).for("update");
    if (!current || current.status !== "confirmed" || current.invoiceId || current.updatedAt > row.createdAt)
      return "unavailable";
    const [attempt] = await tx
      .update(orders)
      .set({ captureStartedAt: new Date() })
      .where(
        and(
          eq(orders.reservationId, row.reservationId),
          eq(orders.paypalOrder, order.id),
          isNull(orders.captureStartedAt),
          isNull(orders.paidAt),
        ),
      )
      .returning({ id: orders.reservationId });
    return attempt ? "claimed" : "pending";
  });
  if (claimed !== "claimed") return { status: claimed };
  await call("/" + order.id + "/capture", {}, row.checkoutKey);
  return settle(row, verify(await call("/" + order.id), row), live);
}

export async function paypalRequest(request: Request, token: string | undefined) {
  const denied = checkHomepageToken(request, token);
  if (denied) return denied;
  const parsed = action.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400, headers });
  try {
    return Response.json(await pay(parsed.data), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}

export async function reconcilePayments() {
  const pending = await db
    .select()
    .from(orders)
    .where(
      and(
        isNotNull(orders.captureStartedAt),
        isNull(orders.paypalCapture),
        isNull(orders.paidAt),
        lte(orders.captureStartedAt, new Date(Date.now() - 60000)),
      ),
    );
  const recent = pending.filter((row) => Date.now() - row.captureStartedAt!.getTime() < 7 * 86400000);
  if (!recent.length) return;
  const { call, live } = await provider();
  for (const row of recent) {
    try {
      await settle(row, verify(await call("/" + row.paypalOrder), row), live);
    } catch {
      /* Keep the uncertain status for the next reconciliation. */
    }
  }
}
