import { grossPrice } from "../../lib/money.ts";
import { bookingSources } from "../../lib/reservation-source.ts";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../actor.ts";
import { db, schema, type Tx } from "./database.ts";
import { UserError } from "../errors.ts";
import { createPmsInvoiceDraft, getPmsInvoice, pmsInvoicePeriod, updatePmsInvoiceDraft } from "./billing.ts";
import { activeHostArticles, activeHostCustomers, hostArticles, hostContacts } from "./host-data.ts";
import { getPmsSettings } from "./settings.ts";
import { listRooms } from "./rooms.ts";
import { formatBookingNumber } from "../../lib/booking-number.ts";

export class ReservationError extends UserError {}
export class RoomOccupiedError extends ReservationError {}

function validIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const reservationItemInputSchema = z
  .object({
    roomId: z.uuid("Bitte ein Zimmer auswählen."),
    occupancy: z.number().int("Die Belegung muss eine ganze Zahl sein.").min(1, "Mindestens eine Person ist erforderlich.").max(100),
    articleId: z.uuid("Bitte einen gültigen Artikel auswählen.").nullable().default(null),
    unitPrice: z.number().int().min(0, "Der Preis darf nicht negativ sein.").max(999_999_999, "Der Preis ist zu hoch.").default(0),
    quantity: z.number().int().min(1, "Die Anzahl muss größer als null sein.").max(2_147_483_647, "Die Anzahl ist zu hoch."),
    arrivalDate: z.string().refine(validIsoDate, "Die Anreise muss ein gültiges Datum sein."),
    departureDate: z.string().refine(validIsoDate, "Die Abreise muss ein gültiges Datum sein."),
    description: z.string().trim().max(2000, "Die Beschreibung darf höchstens 2.000 Zeichen lang sein.").default(""),
  })
  .refine((input) => input.departureDate > input.arrivalDate, { message: "Die Abreise muss nach der Anreise liegen.", path: ["departureDate"] });

export const reservationInputSchema = z.object({
  bookingNumber: z.string().trim().min(1).max(200).optional(),
  source: z.literal(Object.values(bookingSources)).nullable().optional(),
  contactId: z.uuid("Bitte einen Kunden auswählen."),
  items: z
    .array(reservationItemInputSchema)
    .min(1, "Mindestens eine Position ist erforderlich.")
    .max(100, "Eine Reservierung darf höchstens 100 Positionen haben."),
});

export type ReservationInput = z.input<typeof reservationInputSchema>;
export interface ReservationSource {
  externalSource: string;
  externalId: string;
}
export type Reservation = Awaited<ReturnType<typeof listReservations>>[number];

const roomNumberCollator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

export async function listReservations() {
  const [heads, items] = await Promise.all([
    db
      .select({
        id: schema.pmsReservations.id,
        bookingNumber: schema.pmsReservations.bookingNumber,
        source: schema.pmsReservations.source,
        contactId: schema.pmsReservations.contactId,
        invoiceId: schema.pmsReservations.invoiceId,
        homepageTotal: schema.homepageOrders.totalCents,
        paypalPaidAt: schema.homepageOrders.paidAt,
        paypalStarted: schema.homepageOrders.captureStartedAt,
        paypalCapture: schema.homepageOrders.paypalCapture,
        confirmationSentAt: schema.homepageOrders.mailedAt,
        confirmationPending: sql<boolean>`${schema.homepageOrders.nextMailAt} is not null`,
        invoiceSyncPending: schema.pmsReservations.invoiceSyncPending,
        invoiceSyncError: schema.pmsReservations.invoiceSyncError,
        status: schema.pmsReservations.status,
        canceledAt: schema.pmsReservations.canceledAt,
      })
      .from(schema.pmsReservations)
      .leftJoin(schema.homepageOrders,eq(schema.homepageOrders.reservationId,schema.pmsReservations.id)),
    db
      .select({
        id: schema.pmsReservationItems.id,
        reservationId: schema.pmsReservationItems.reservationId,
        position: schema.pmsReservationItems.position,
        roomId: schema.pmsReservationItems.roomId,
        occupancy: schema.pmsReservationItems.occupancy,
        articleId: schema.pmsReservationItems.articleId,
        unitPrice: schema.pmsReservationItems.unitPrice,
        quantity: schema.pmsReservationItems.quantity,
        arrivalDate: schema.pmsReservationItems.arrivalDate,
        departureDate: schema.pmsReservationItems.departureDate,
        description: schema.pmsReservationItems.description,
        canceledAt: schema.pmsReservationItems.canceledAt,
        roomNumber: schema.pmsRooms.number,
        roomName: schema.pmsRooms.name,
      })
      .from(schema.pmsReservationItems)
      .innerJoin(schema.pmsRooms, eq(schema.pmsReservationItems.roomId, schema.pmsRooms.id))
      .orderBy(asc(schema.pmsReservationItems.position)),
  ]);
  const [contacts, articles] = await Promise.all([
    hostContacts([...new Set(heads.map((head) => head.contactId))]),
    hostArticles([...new Set(items.flatMap((item) => (item.articleId ? [item.articleId] : [])))]),
  ]);
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const articlesById = new Map(articles.map((article) => [article.id, article]));
  const enrichedItems = items.map((rawItem) => {
    const article = rawItem.articleId ? articlesById.get(rawItem.articleId) : undefined;
    return {
      ...rawItem,
      articleNumber: article?.number ?? null,
      articleDescription: article?.description ?? null,
      articleUnit: article?.unit ?? null,
      articleTaxRate: article?.taxRate ?? null,
      articlePriceIncludesTax: article?.priceIncludesTax ?? null,
    };
  });
  const byReservation = new Map<string, typeof enrichedItems>();
  for (const item of enrichedItems) {
    const reservationItems = byReservation.get(item.reservationId) ?? [];
    reservationItems.push(item);
    byReservation.set(item.reservationId, reservationItems);
  }
  return heads
    .map((head) => ({ ...head, contactName: contactsById.get(head.contactId)?.name ?? "Unbekannter Gast", items: byReservation.get(head.id) ?? [] }))
    .sort((left, right) => {
      const firstLeft = left.items[0];
      const firstRight = right.items[0];
      return (
        (firstLeft?.arrivalDate ?? "").localeCompare(firstRight?.arrivalDate ?? "") ||
        roomNumberCollator.compare(firstLeft?.roomNumber ?? "", firstRight?.roomNumber ?? "")
      );
    });
}

export async function reservationFormOptions() {
  const [rooms, contacts, articles, settings] = await Promise.all([
    listRooms(),
    activeHostCustomers(),
    activeHostArticles(),
    getPmsSettings(),
  ]);
  rooms.sort((left, right) => roomNumberCollator.compare(left.number, right.number));
  const defaultArticleId = articles.some((article) => article.id === settings.defaultArticleId) ? settings.defaultArticleId : null;
  return {
    rooms,
    contacts,
    articles,
    defaultArticleId,
    dateFormat: settings.dateFormat,
    bookingNumberFormat: settings.bookingNumberFormat,
    scrollDays: settings.scrollDays,
  };
}

async function validateReferences(input: z.output<typeof reservationInputSchema>): Promise<void> {
  const roomIds = [...new Set(input.items.map((item) => item.roomId))];
  const articleIds = [...new Set(input.items.flatMap((item) => (item.articleId ? [item.articleId] : [])))];
  const [rooms, roomRates, [contact], articles] = await Promise.all([
    db
      .select({ id: schema.pmsRooms.id, archivedAt: schema.pmsRooms.archivedAt, capacity: schema.pmsRooms.capacity })
      .from(schema.pmsRooms)
      .where(inArray(schema.pmsRooms.id, roomIds)),
    db
      .select({ roomId: schema.pmsRoomRates.roomId, occupancy: schema.pmsRoomRates.occupancy })
      .from(schema.pmsRoomRates)
      .where(inArray(schema.pmsRoomRates.roomId, roomIds)),
    hostContacts([input.contactId]),
    hostArticles(articleIds),
  ]);
  const roomsById = new Map(rooms.map((room) => [room.id, room]));
  const occupanciesByRoom = new Map<string, Set<number>>();
  for (const rate of roomRates) {
    const occupancies = occupanciesByRoom.get(rate.roomId) ?? new Set<number>();
    occupancies.add(rate.occupancy);
    occupanciesByRoom.set(rate.roomId, occupancies);
  }
  for (const roomId of roomIds) {
    const room = roomsById.get(roomId);
    if (!room) throw new ReservationError("Zimmer nicht gefunden.");
    if (room.archivedAt) throw new ReservationError("Das Zimmer ist archiviert.");
  }
  for (const item of input.items) {
    const room = roomsById.get(item.roomId)!;
    const configuredOccupancies = occupanciesByRoom.get(item.roomId);
    if (configuredOccupancies && !configuredOccupancies.has(item.occupancy)) {
      throw new ReservationError("Für diese Personenzahl ist am Zimmer kein Preis hinterlegt.");
    }
    if (!configuredOccupancies && item.occupancy > room.capacity) {
      throw new ReservationError(`Das Zimmer ist nur für ${room.capacity} Personen ausgelegt.`);
    }
  }
  if (!contact) throw new ReservationError("Kontakt nicht gefunden.");
  if (!contact.isCustomer) throw new ReservationError("Der Kontakt besitzt keine Kundenrolle.");
  if (contact.archivedAt) throw new ReservationError("Der Kunde ist archiviert.");
  const articlesById = new Map(articles.map((article) => [article.id, article]));
  for (const articleId of articleIds) {
    const article = articlesById.get(articleId);
    if (!article) throw new ReservationError("Artikel nicht gefunden.");
    if (article.archivedAt) throw new ReservationError("Der Artikel ist archiviert.");
  }
}

function isOverlap(error: unknown): boolean {
  const pg = (error as { cause?: { code?: string; constraint_name?: string; constraint?: string } } | null)?.cause;
  return pg?.code === "23P01" && ["pms_reservations_no_overlap", "pms_reservation_items_no_overlap"].includes(pg.constraint_name ?? pg.constraint ?? "");
}

async function translateOverlap<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const pg = (error as { cause?: { code?: string; constraint_name?: string; constraint?: string } } | null)?.cause;
    if (pg?.code === "23505" && (pg.constraint_name ?? pg.constraint) === "pms_reservations_booking_number_unique")
      throw new ReservationError("Diese Buchungsnummer ist bereits vergeben.");
    if (isOverlap(error)) throw new RoomOccupiedError("Das Zimmer ist in diesem Zeitraum bereits reserviert.");
    throw error;
  }
}

const itemRows = (reservationId: string, items: z.output<typeof reservationItemInputSchema>[]) =>
  items.map((item, index) => ({ ...item, reservationId, position: index + 1 }));

async function nextBookingNumber(tx: Tx) {
  const year = Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Europe/Berlin" }).format(new Date()));
  await tx.insert(schema.pmsSettings).values({ id: 1 }).onConflictDoNothing();
  const [numbering] = await tx
    .update(schema.pmsSettings)
    .set({
      bookingNumberCounter: sql<number>`case when ${schema.pmsSettings.bookingNumberFormat} ~* 'y{2}' and ${schema.pmsSettings.bookingNumberYear} is distinct from ${year} then 1 else ${schema.pmsSettings.bookingNumberCounter} + 1 end`,
      bookingNumberYear: year,
      updatedAt: new Date(),
    })
    .where(eq(schema.pmsSettings.id, 1))
    .returning({ format: schema.pmsSettings.bookingNumberFormat, counter: schema.pmsSettings.bookingNumberCounter });
  if (!numbering) throw new ReservationError("Die Buchungsnummer konnte nicht erzeugt werden.");
  return formatBookingNumber(numbering.format, numbering.counter, year);
}

export async function createReservation(actor: string, input: ReservationInput, source?: ReservationSource) {
  const values = reservationInputSchema.parse(input);
  await validateReferences(values);
  return translateOverlap(() => withActor(actor, tx => insertReservation(tx, values, source)));
}

/** Call inside the transaction that validated the room allocation and resolved the contact. */
export async function insertReservation(
  tx: Tx, values: z.output<typeof reservationInputSchema>, source?: ReservationSource,
) {
  const first = values.items[0]!;
  const id = randomUUID();
  const bookingNumber = values.source && values.bookingNumber ? values.bookingNumber : await nextBookingNumber(tx);
  const [row] = await tx
    .insert(schema.pmsReservations)
    .values({
      id,
      bookingNumber,
      contactId: values.contactId,
      roomId: first.roomId,
      arrivalDate: first.arrivalDate,
      departureDate: first.departureDate,
      note: first.description,
      source: values.source,
      externalSource: source?.externalSource,
      externalId: source?.externalId,
    })
    .returning();
  await tx.insert(schema.pmsReservationItems).values(itemRows(row!.id, values.items));
  return { ...row!, items: values.items };
}

async function editableReservation(id: string) {
  const [reservation] = await db.select().from(schema.pmsReservations).where(eq(schema.pmsReservations.id, id));
  if (!reservation) throw new ReservationError("Reservierung nicht gefunden.");
  if (reservation.status === "canceled") throw new ReservationError("Eine stornierte Reservierung kann nicht geändert werden.");
  return reservation;
}

export async function updateReservation(actor: string, id: string, input: ReservationInput) {
  const existing = await editableReservation(id);
  if (existing.invoiceId) {
    const invoice = await getPmsInvoice(existing.invoiceId);
    if (invoice.status === "final") {
      throw new ReservationError("Die Reservierung kann nicht geändert werden, weil die Rechnung bereits festgeschrieben ist. Änderungen erfordern eine Korrektur oder ein Storno in Haben.");
    }
  }
  const values = reservationInputSchema.parse(input);
  await validateReferences(values);
  const row = await translateOverlap(() =>
    withActor(actor, async (tx) => {
      const first = values.items[0]!;
      const [row] = await tx
        .update(schema.pmsReservations)
        .set({
          bookingNumber: values.source ? values.bookingNumber : undefined,
          source: values.source,
          contactId: values.contactId,
          roomId: first.roomId,
          arrivalDate: first.arrivalDate,
          departureDate: first.departureDate,
          note: first.description,
          invoiceSyncPending: Boolean(existing.invoiceId),
          invoiceSyncError: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.pmsReservations.id, id))
        .returning();
      await tx.delete(schema.pmsReservationItems).where(eq(schema.pmsReservationItems.reservationId, id));
      await tx.insert(schema.pmsReservationItems).values(itemRows(id, values.items));
      return { ...row!, items: values.items };
    }),
  );
  if (existing.invoiceId) await synchronizeInvoiceDraft(actor, id, existing.invoiceId);
  return row;
}

export async function cancelReservation(actor: string, id: string): Promise<void> {
  await editableReservation(id);
  await withActor(actor, async (tx) => {
    const canceledAt = new Date();
    await tx
      .update(schema.pmsReservations)
      .set({ status: "canceled", canceledAt, updatedAt: canceledAt })
      .where(and(eq(schema.pmsReservations.id, id), eq(schema.pmsReservations.status, "confirmed")));
    await tx.update(schema.pmsReservationItems).set({ canceledAt, updatedAt: canceledAt }).where(eq(schema.pmsReservationItems.reservationId, id));
  });
}

function invoiceDraftInput(reservation: Reservation) {
  if (reservation.items.length === 0) throw new ReservationError("Die Reservierung enthält keine Positionen.");
  const serviceFrom = reservation.items.map((item) => item.arrivalDate).sort()[0]!;
  const serviceTo = reservation.items.map((item) => item.departureDate).sort().at(-1)!;
  const lines = reservation.items.map((item) => {
    const detail = [
      `Zimmer ${item.roomNumber}${item.roomName ? ` (${item.roomName})` : ""}`,
      `${item.occupancy} ${item.occupancy === 1 ? "Person" : "Personen"}`,
      pmsInvoicePeriod(item.arrivalDate, item.departureDate),
      item.description,
    ]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 2000);
    const taxRate = item.articleTaxRate ?? 1900;
    return {
      description: item.articleDescription || "Übernachtung",
      detail,
      itemNumber: item.articleNumber ?? "",
      quantity: item.quantity,
      unit: item.articleUnit ?? "Tag",
      unitPrice: grossPrice(item.unitPrice, taxRate, item.articlePriceIncludesTax ?? true),
      taxRate,
      arbeitskosten: false,
    };
  });
  return { contactId: reservation.contactId, reservationId: reservation.id, serviceFrom, serviceTo, lines };
}

async function synchronizationFailed(actor: string, id: string, error: unknown): Promise<never> {
  const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
  await withActor(actor, (tx) =>
    tx
      .update(schema.pmsReservations)
      .set({ invoiceSyncPending: true, invoiceSyncError: detail, updatedAt: new Date() })
      .where(eq(schema.pmsReservations.id, id)),
  );
  throw new ReservationError("Die Reservierung wurde gespeichert, aber der Rechnungsentwurf konnte nicht aktualisiert werden. Bitte später erneut speichern.");
}

async function synchronizeInvoiceDraft(actor: string, id: string, invoiceId: string): Promise<void> {
  try {
    const reservation = (await listReservations()).find((candidate) => candidate.id === id);
    if (!reservation) throw new ReservationError("Reservierung nicht gefunden.");
    await updatePmsInvoiceDraft(invoiceId, invoiceDraftInput(reservation));
  } catch (error) {
    await synchronizationFailed(actor, id, error);
  }
  await withActor(actor, (tx) =>
    tx
      .update(schema.pmsReservations)
      .set({ invoiceSyncPending: false, invoiceSyncError: null, updatedAt: new Date() })
      .where(eq(schema.pmsReservations.id, id)),
  );
}

/** Erstellt aus allen Aufenthaltspositionen einen Rechnungsentwurf über die öffentliche Rechnungsschnittstelle. */
export async function createReservationInvoice(actor: string, id: string, _issueDate: string) {
  const reservation = (await listReservations()).find((candidate) => candidate.id === id);
  if (!reservation) throw new ReservationError("Reservierung nicht gefunden.");
  if (reservation.status === "canceled") throw new ReservationError("Für eine stornierte Reservierung kann keine Rechnung erstellt werden.");
  if (reservation.invoiceId) throw new ReservationError("Für diese Reservierung wurde bereits eine Rechnung erstellt.");
  const invoice = await createPmsInvoiceDraft(invoiceDraftInput(reservation));
  const linked = await withActor(actor, (tx) =>
    tx
      .update(schema.pmsReservations)
      .set({ invoiceId: invoice.id, invoiceSyncPending: false, invoiceSyncError: null, updatedAt: new Date() })
      .where(and(eq(schema.pmsReservations.id, id), isNull(schema.pmsReservations.invoiceId)))
      .returning({ id: schema.pmsReservations.id }),
  );
  if (linked.length === 0) {
    throw new ReservationError("Für diese Reservierung wurde bereits eine Rechnung erstellt.");
  }
  return invoice;
}
