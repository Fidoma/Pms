import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { dirtyRoomIdsForDepartures } from "../../lib/room-cleaning.ts";
import { withActor } from "../actor.ts";
import { db, schema } from "./database.ts";
import { isUniqueViolation, UserError } from "../errors.ts";

export type RoomRate = Pick<typeof schema.pmsRoomRates.$inferSelect, "id" | "occupancy" | "unitPrice">;
export type Room = typeof schema.pmsRooms.$inferSelect & { rates: RoomRate[]; lastCleanedAt: Date | null };

export class RoomError extends UserError {}

const roomRateInputSchema = z.object({
  occupancy: z.number().int("Die Belegung muss eine ganze Zahl sein.").min(1).max(100),
  unitPrice: z.number().int().min(0, "Der Preis darf nicht negativ sein.").max(999_999_999, "Der Preis ist zu hoch."),
});

export const roomInputSchema = z
  .object({
    number: z.string().trim().min(1, "Zimmernummer fehlt.").max(50, "Die Zimmernummer darf höchstens 50 Zeichen lang sein."),
    name: z.string().trim().max(100, "Die Bezeichnung darf höchstens 100 Zeichen lang sein.").default(""),
    rates: z.array(roomRateInputSchema).min(1, "Mindestens ein Belegungspreis ist erforderlich.").max(100),
  })
  .superRefine((input, context) => {
    const occupancies = new Set<number>();
    input.rates.forEach((rate, index) => {
      if (occupancies.has(rate.occupancy)) {
        context.addIssue({ code: "custom", path: ["rates", index, "occupancy"], message: "Für diese Belegung ist bereits ein Preis vorhanden." });
      }
      occupancies.add(rate.occupancy);
    });
  })
  .transform((input) => ({ ...input, capacity: Math.max(...input.rates.map((rate) => rate.occupancy)) }));

export type RoomInput = z.input<typeof roomInputSchema>;

const roomNumberCollator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** Aktive Zimmer zuerst, innerhalb der Gruppen nach natürlich gelesener Zimmernummer */
export async function listRooms({ archived = false }: { archived?: boolean } = {}): Promise<Room[]> {
  const [rows, rates, cleanings] = await Promise.all([
    db.select().from(schema.pmsRooms).where(archived ? undefined : isNull(schema.pmsRooms.archivedAt)).orderBy(asc(schema.pmsRooms.archivedAt)),
    db.select().from(schema.pmsRoomRates).orderBy(asc(schema.pmsRoomRates.occupancy)),
    db.select().from(schema.pmsRoomCleanings).orderBy(desc(schema.pmsRoomCleanings.cleanedAt)),
  ]);
  const ratesByRoom = new Map<string, RoomRate[]>();
  for (const rate of rates) {
    const roomRates = ratesByRoom.get(rate.roomId) ?? [];
    roomRates.push({ id: rate.id, occupancy: rate.occupancy, unitPrice: rate.unitPrice });
    ratesByRoom.set(rate.roomId, roomRates);
  }
  const lastCleaningByRoom = new Map<string, Date>();
  for (const cleaning of cleanings) {
    if (!lastCleaningByRoom.has(cleaning.roomId)) lastCleaningByRoom.set(cleaning.roomId, cleaning.cleanedAt);
  }
  return rows.map((room) => ({ ...room, rates: ratesByRoom.get(room.id) ?? [], lastCleanedAt: lastCleaningByRoom.get(room.id) ?? null })).sort((left, right) => {
    const archiveOrder = Number(Boolean(left.archivedAt)) - Number(Boolean(right.archivedAt));
    return archiveOrder || roomNumberCollator.compare(left.number, right.number);
  });
}

async function translateNumberConflict<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isUniqueViolation(error, "pms_rooms_number_unique")) throw new RoomError("Diese Zimmernummer gibt es bereits.");
    throw error;
  }
}

export async function createRoom(actor: string, input: RoomInput): Promise<Room> {
  const values = roomInputSchema.parse(input);
  return translateNumberConflict(async () => {
    return withActor(actor, async (tx) => {
      const { rates, ...roomValues } = values;
      const [row] = await tx.insert(schema.pmsRooms).values(roomValues).returning();
      const insertedRates = await tx
        .insert(schema.pmsRoomRates)
        .values(rates.map((rate) => ({ ...rate, roomId: row!.id })))
        .returning({ id: schema.pmsRoomRates.id, occupancy: schema.pmsRoomRates.occupancy, unitPrice: schema.pmsRoomRates.unitPrice });
      return { ...row!, rates: insertedRates, lastCleanedAt: null };
    });
  });
}

export async function updateRoom(actor: string, id: string, input: RoomInput): Promise<Room> {
  const values = roomInputSchema.parse(input);
  const row = await translateNumberConflict(async () => {
    return withActor(actor, async (tx) => {
      const { rates, ...roomValues } = values;
      const [updated] = await tx
        .update(schema.pmsRooms)
        .set({ ...roomValues, updatedAt: new Date() })
        .where(eq(schema.pmsRooms.id, id))
        .returning();
      if (!updated) return undefined;
      await tx.delete(schema.pmsRoomRates).where(eq(schema.pmsRoomRates.roomId, id));
      const insertedRates = await tx
        .insert(schema.pmsRoomRates)
        .values(rates.map((rate) => ({ ...rate, roomId: id })))
        .returning({ id: schema.pmsRoomRates.id, occupancy: schema.pmsRoomRates.occupancy, unitPrice: schema.pmsRoomRates.unitPrice });
      const [lastCleaning] = await tx
        .select({ cleanedAt: schema.pmsRoomCleanings.cleanedAt })
        .from(schema.pmsRoomCleanings)
        .where(eq(schema.pmsRoomCleanings.roomId, id))
        .orderBy(desc(schema.pmsRoomCleanings.cleanedAt))
        .limit(1);
      return { ...updated, rates: insertedRates, lastCleanedAt: lastCleaning?.cleanedAt ?? null };
    });
  });
  if (!row) throw new RoomError("Zimmer nicht gefunden.");
  return row;
}

/** Zimmer bleiben für spätere Reservierungen erhalten und werden deshalb nur archiviert. */
export async function setRoomArchived(actor: string, id: string, archived: boolean): Promise<void> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .update(schema.pmsRooms)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(schema.pmsRooms.id, id))
      .returning({ id: schema.pmsRooms.id }),
  );
  if (!row) throw new RoomError("Zimmer nicht gefunden.");
}

/** Ändert den kompakten Zimmerstatus im Belegungsplan. */
export async function setRoomCleaningStatus(actor: string, id: string, status: "clean" | "dirty"): Promise<void> {
  const [row] = await withActor(actor, async (tx) => {
    const now = new Date();
    const rows = await tx
      .update(schema.pmsRooms)
      .set({ cleaningStatus: status, updatedAt: now })
      .where(eq(schema.pmsRooms.id, id))
      .returning({ id: schema.pmsRooms.id });
    if (rows[0] && status === "clean") await tx.insert(schema.pmsRoomCleanings).values({ roomId: id, cleanedAt: now });
    return rows;
  });
  if (!row) throw new RoomError("Zimmer nicht gefunden.");
}

/** Markiert beim Laden des Belegungsplans Zimmer mit heutiger, nicht stornierter Abreise als ungereinigt. */
export async function markDepartingRoomsDirty(today: string): Promise<void> {
  const departures = await db
    .select({
      roomId: schema.pmsReservationItems.roomId,
      reservationStatus: schema.pmsReservations.status,
    })
    .from(schema.pmsReservationItems)
    .innerJoin(schema.pmsReservations, eq(schema.pmsReservationItems.reservationId, schema.pmsReservations.id))
    .where(eq(schema.pmsReservationItems.departureDate, today));
  const roomIds = dirtyRoomIdsForDepartures(departures);
  if (roomIds.length === 0) return;

  await db
    .update(schema.pmsRooms)
    .set({ cleaningStatus: "dirty", updatedAt: new Date() })
    .where(and(eq(schema.pmsRooms.cleaningStatus, "clean"), inArray(schema.pmsRooms.id, roomIds)));
}
