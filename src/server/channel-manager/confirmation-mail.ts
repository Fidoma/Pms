import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import { createTransport } from "nodemailer";
import { z } from "zod";
import { db } from "../db.ts";
import { homepageOrders as orders, pmsReservations as reservations } from "../schema.ts";

type Mail = NonNullable<typeof orders.$inferSelect.mail>;
const euro = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const date = (iso: string) => iso.split("-").reverse().join(".");
const categories = ["", "Einzelzimmer", "Doppelzimmer", "Familienzimmer"];

export function confirmationMail(
  input: {
    arrival: string;
    departure: string;
    quantity: number;
    contact: { name: string; email: string };
    rooms: { capacity: number; guests: number; expectedCents: number }[];
  },
  number: string,
  totalCents: number,
): Mail {
  return {
    to: input.contact.email,
    body: [
      "Guten Tag " + input.contact.name + ",",
      "",
      "vielen Dank für Ihre Buchung im Hotel Rosenbach. Wir bestätigen Ihren Aufenthalt verbindlich.",
      "",
      "Buchungsnummer: " + number,
      "Anreise: " + date(input.arrival),
      "Abreise: " + date(input.departure),
      "",
      ...input.rooms.map(
        (r) =>
          input.quantity +
          " × " +
          categories[r.capacity] +
          " · " +
          r.guests +
          (r.guests === 1 ? " Person" : " Personen") +
          " je Zimmer · " +
          euro.format(r.expectedCents / 100),
      ),
      "Gesamtpreis: " + euro.format(totalCents / 100),
      "",
      "Ihre Reservierung gilt auch ohne Vorauszahlung. Offene Beträge können Sie im Hotel bezahlen.",
      "Bei Fragen oder Änderungswünschen nennen Sie uns bitte Ihre Buchungsnummer.",
      "",
      "Wir freuen uns auf Sie!",
      "Ihr Team vom Hotel Rosenbach",
      "Ihmenfeldstr. 4–6, 72766 Reutlingen",
      "07121 45128 · info@hotel-rosenbach.de",
    ].join("\n"),
  };
}

export function smtpSettings() {
  const { MAIL_HOST: host, MAIL_USERNAME: user, MAIL_PASSWORD: pass } = process.env;
  const from = process.env.MAIL_FROM || user;
  const port = Number(process.env.MAIL_PORT || 587);
  if (
    !host ||
    !user ||
    !pass ||
    !from ||
    !z.email().safeParse(from).success ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    return null;
  return { host, user, pass, port, from };
}

export async function sendMail(mail: Mail, id: string) {
  const settings = smtpSettings();
  if (!settings) throw new Error("SMTP fehlt");
  const { host, port, user, pass, from } = settings;
  const smtp = createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  await smtp.sendMail({
    from: { name: "Hotel Rosenbach", address: from },
    to: mail.to,
    subject: "Ihre Buchungsbestätigung · Hotel Rosenbach",
    messageId: "<reservation-" + id + "@" + from.split("@")[1] + ">",
    text: mail.body,
  });
}

// Claim before SMTP I/O. A crashed worker releases its claim after five minutes.
export async function deliverConfirmations(send = sendMail) {
  const due = await db
    .select({ id: orders.reservationId })
    .from(orders)
    .where(and(isNotNull(orders.mail), lte(orders.nextMailAt, new Date())))
    .orderBy(orders.nextMailAt)
    .limit(10);
  for (const { id } of due) {
    const [claimed] = await db
      .update(orders)
      .set({
        nextMailAt: new Date(Date.now() + 300000),
        mailAttempts: sql`${orders.mailAttempts} + 1`,
      })
      .where(and(eq(orders.reservationId, id), lte(orders.nextMailAt, new Date())))
      .returning({ mail: orders.mail, attempts: orders.mailAttempts, created: orders.createdAt });
    if (!claimed?.mail) continue;
    const [stay] = await db.select({ status: reservations.status }).from(reservations).where(eq(reservations.id, id));
    if (stay?.status !== "confirmed" || Date.now() - claimed.created.getTime() > 86400000) {
      await db.update(orders).set({ mail: null, nextMailAt: null }).where(eq(orders.reservationId, id));
      continue;
    }
    try {
      await send(claimed.mail, id);
    } catch {
      const retry = claimed.attempts < 6;
      await db
        .update(orders)
        .set(
          retry ? { nextMailAt: new Date(Date.now() + 60000 * 3 ** (claimed.attempts - 1)) } : { nextMailAt: null, mail: null },
        )
        .where(eq(orders.reservationId, id));
      continue;
    }
    await db.update(orders).set({ mailedAt: new Date(), mail: null, nextMailAt: null }).where(eq(orders.reservationId, id));
  }
}
