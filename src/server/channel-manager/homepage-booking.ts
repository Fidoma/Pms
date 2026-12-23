import { createHash } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../actor.ts";
import { createHabenContact, listHabenContacts } from "../haben-api.ts";
import { availableRoomRates } from "../pms/availability.ts";
import { insertReservation, reservationInputSchema } from "../pms/reservations.ts";
import { confirmationMail, smtpSettings } from "./confirmation-mail.ts";
import { paypalSettings } from "./paypal.ts";
import { homepageOrders, pmsReservations } from "../schema.ts";
import { checkHomepageToken, headers } from "./homepage.ts";

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^<>\p{Cc}]+$/u);
const count = z.int().min(1).max(3);
const booking = z
  .strictObject({
    requestId: z.uuid(),
    arrival: z.iso.date(),
    departure: z.iso.date(),
    quantity: count,
    rooms: z
      .array(
        z
          .strictObject({
            capacity: count,
            guests: count,
            expectedCents: z.int().positive(),
          })
          .refine((r) => r.guests <= r.capacity),
      )
      .min(1)
      .max(3),
    contact: z.strictObject({
      name: text(100).min(2),
      street: text(200),
      country: z.string().regex(/^[A-Z]{2}$/),
      postalCode: text(20),
      city: text(100),
      email: z.email().max(254),
      phone: z
        .string()
        .trim()
        .regex(/^(?:[+0-9() .\/-]{5,40})?$/),
    }),
  })
  .refine(
    (input) =>
      input.arrival < input.departure &&
      Date.parse(input.departure) - Date.parse(input.arrival) <= 30 * 86400000 &&
      new Set(input.rooms.map((r) => r.capacity)).size === input.rooms.length,
  );

type Booking = z.output<typeof booking>;
class Conflict extends Error {}

async function resolveContact(contact: Booking["contact"]) {
  const matches = (await listHabenContacts()).filter(
    (c) =>
      !c.archived &&
      (c.email ?? "").trim().toLowerCase() === contact.email.toLowerCase() &&
      c.name.trim() === contact.name &&
      c.strasse === contact.street &&
      c.plz === contact.postalCode &&
      c.ort === contact.city &&
      c.land === contact.country,
  );
  if (matches.length === 1) return matches[0]!.id;
  return (
    await createHabenContact({
      name: contact.name,
      email: contact.email,
      strasse: contact.street,
      plz: contact.postalCode,
      ort: contact.city,
      telefon: contact.phone,
      land: contact.country,
    })
  ).id;
}

function receipt(number: string, totalCents: number, order?: typeof homepageOrders.$inferSelect) {
  const paypal = paypalSettings();
  return {
    number,
    totalCents,
    mailStatus: order?.mailedAt ? "sent" : order?.mail ? "queued" : "unavailable",
    ...(paypal && order && !order.paypalCapture ? { paypalKey: order.checkoutKey, sandbox: !paypal.live } : {}),
    ...(order?.paidAt ? { paid: true } : {}),
  };
}
async function confirm(input: Booking) {
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const externalId = input.requestId + ":" + fingerprint;
  const totalCents = input.rooms.reduce((sum, r) => sum + r.expectedCents, 0);
  return withActor("homepage", async (tx) => {
    // All homepage allocations use the same lock. Exclusion constraints also protect against other channels.
    await tx.execute(sql`select pg_advisory_xact_lock(724170)`);
    const [existing] = await tx
      .select({
        id: pmsReservations.id,
        externalId: pmsReservations.externalId,
        number: pmsReservations.bookingNumber,
        status: pmsReservations.status,
      })
      .from(pmsReservations)
      .where(and(eq(pmsReservations.externalSource, "homepage"), like(pmsReservations.externalId, input.requestId + ":%")));
    if (existing) {
      if (existing.externalId !== externalId || existing.status !== "confirmed") throw new Conflict();
      const [order] = await tx.select().from(homepageOrders).where(eq(homepageOrders.reservationId, existing.id));
      return receipt(existing.number, order?.totalCents ?? totalCents, order);
    }
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    if (input.arrival < today) throw new Conflict();
    const nights = (Date.parse(input.departure) - Date.parse(input.arrival)) / 86400000;
    const rates = await availableRoomRates(tx, input.arrival, input.departure).for("share");
    const items = input.rooms.flatMap((selection) => {
      const chosen = rates
        .filter((rate) => rate.capacity === selection.capacity && rate.occupancy === selection.guests)
        .slice(0, input.quantity);
      if (
        chosen.length !== input.quantity ||
        chosen.reduce((sum, rate) => sum + rate.price * nights, 0) !== selection.expectedCents
      )
        throw new Conflict();
      return chosen.map((rate) => ({
        roomId: rate.roomId,
        occupancy: rate.occupancy,
        unitPrice: rate.price,
        quantity: nights * 1000,
        arrivalDate: input.arrival,
        departureDate: input.departure,
        description: "Direktbuchung über die Hotel-Homepage",
      }));
    });
    const contactId = await resolveContact(input.contact);
    const saved = await insertReservation(tx, reservationInputSchema.parse({ contactId, items }), {
      externalSource: "homepage",
      externalId,
    });
    const amount = items.reduce((sum, item) => sum + item.unitPrice * nights, 0);
    const mail = smtpSettings() ? confirmationMail(input, saved.bookingNumber, amount) : null;
    const [order] = await tx
      .insert(homepageOrders)
      .values({ reservationId: saved.id, totalCents: amount, mail, nextMailAt: mail ? new Date() : null })
      .returning();
    return receipt(saved.bookingNumber, amount, order);
  });
}

export async function homepageBooking(request: Request, token: string | undefined) {
  const denied = checkHomepageToken(request, token);
  if (denied) return denied;
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  const result = booking.safeParse(await request.json().catch(() => null));
  if (!result.success) return new Response(null, { status: 400, headers });
  try {
    return Response.json(await confirm(result.data), { headers });
  } catch (error) {
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    return new Response(null, { status: error instanceof Conflict || code === "23P01" ? 409 : 503, headers });
  }
}
