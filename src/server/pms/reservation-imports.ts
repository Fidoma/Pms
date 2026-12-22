import { and, eq } from "drizzle-orm";
import { bookingSources } from "../../lib/reservation-source.ts";
import { z } from "zod";
import { createHabenContact, listHabenContacts, type HabenContact } from "../haben-api.ts";
import { isUniqueViolation, UserError } from "../errors.ts";
import { db, schema } from "./database.ts";
import { createReservation, reservationFormOptions } from "./reservations.ts";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Das Datum muss im Format JJJJ-MM-TT stehen.");

export const reservationImportInputSchema = z.object({
  sourceMessageId: z.string().trim().min(1, "Die Message-ID fehlt.").max(998),
  bookingReference: z.string().trim().max(200).default(""),
  contactId: z.uuid().nullable().default(null),
  contact: z.object({
    name: z.string().trim().min(1, "Der Name fehlt.").max(200),
    email: z.string().trim().email("Die E-Mail-Adresse ist ungültig."),
    street: z.string().trim().max(200).default(""),
    postalCode: z.string().trim().max(20).default(""),
    city: z.string().trim().max(100).default(""),
    country: z.string().trim().length(2).default("DE"),
    phone: z.string().trim().max(100).default(""),
    vatId: z.string().trim().max(40).default(""),
  }),
  item: z
    .object({
      roomId: z.uuid("Bitte ein Zimmer auswählen."),
      occupancy: z.number().int().min(1).max(100),
      articleId: z.uuid().nullable().default(null),
      unitPrice: z.number().int().min(0).max(999_999_999),
      arrivalDate: isoDate,
      departureDate: isoDate,
      description: z.string().trim().max(2000).default(""),
    })
    .refine((item) => item.departureDate > item.arrivalDate, { message: "Die Abreise muss nach der Anreise liegen." }),
});

export type ReservationImportInput = z.input<typeof reservationImportInputSchema>;

const normalizeEmail = (value: string) => value.trim().toLocaleLowerCase("de");

export function matchingCustomer(contacts: HabenContact[], email: string): HabenContact | null {
  const matches = contacts.filter((contact) => !contact.archived && normalizeEmail(contact.email) === normalizeEmail(email));
  if (matches.length > 1) throw new UserError("Zu dieser E-Mail-Adresse gibt es mehrere Kunden. Bitte im PMS bereinigen oder einen Kunden auswählen.");
  return matches[0] ?? null;
}

const existingImport = async (sourceMessageId: string) => {
  const [row] = await db
    .select({ id: schema.pmsReservations.id, bookingNumber: schema.pmsReservations.bookingNumber })
    .from(schema.pmsReservations)
    .where(and(eq(schema.pmsReservations.externalSource, "webmail"), eq(schema.pmsReservations.externalId, sourceMessageId)))
    .limit(1);
  return row ?? null;
};

export async function reservationImportOptions(email: string) {
  const [options, contacts] = await Promise.all([reservationFormOptions(), listHabenContacts()]);
  const match = email ? matchingCustomer(contacts, email) : null;
  return {
    rooms: options.rooms.map(({ id, number, name, capacity, rates }) => ({ id, number, name, capacity, rates })),
    articles: options.articles.map(({ id, number, description, unitPrice }) => ({ id, number, description, unitPrice })),
    defaultArticleId: options.defaultArticleId,
    matchingContact: match ? { id: match.id, name: match.name, email: match.email, city: match.ort } : null,
  };
}

async function contactForImport(input: z.output<typeof reservationImportInputSchema>): Promise<string> {
  if (input.contactId) return input.contactId;
  const existing = matchingCustomer(await listHabenContacts(), input.contact.email);
  if (existing) return existing.id;
  const created = await createHabenContact({
    name: input.contact.name,
    email: input.contact.email,
    strasse: input.contact.street,
    plz: input.contact.postalCode,
    ort: input.contact.city,
    land: input.contact.country,
    telefon: input.contact.phone,
    ustId: input.contact.vatId,
  });
  return created.id;
}

const nights = (arrival: string, departure: string) =>
  Math.round((Date.parse(`${departure}T00:00:00Z`) - Date.parse(`${arrival}T00:00:00Z`)) / 86_400_000);

export async function importReservation(actor: string, raw: ReservationImportInput) {
  const input = reservationImportInputSchema.parse(raw);
  const duplicate = await existingImport(input.sourceMessageId);
  if (duplicate) return { ...duplicate, created: false };

  const contactId = await contactForImport(input);
  const stay = nights(input.item.arrivalDate, input.item.departureDate);
  if (stay < 1) throw new UserError("Die Abreise muss nach der Anreise liegen.");
  const description = [input.bookingReference ? `Externe Buchung ${input.bookingReference}` : "", input.item.description].filter(Boolean).join(" · ");
  try {
    const reservation = await createReservation(
      actor,
      {
        contactId,
        source: bookingSources.webmail,
        items: [{ ...input.item, description, quantity: stay * 1000 }],
      },
      {
        externalSource: "webmail",
        externalId: input.sourceMessageId,
      },
    );
    return { id: reservation.id, bookingNumber: reservation.bookingNumber, created: true };
  } catch (error) {
    if (isUniqueViolation(error, "pms_reservations_external_unique")) {
      const concurrent = await existingImport(input.sourceMessageId);
      if (concurrent) return { ...concurrent, created: false };
    }
    throw error;
  }
}
