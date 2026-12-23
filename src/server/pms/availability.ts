import { and, eq, gt, isNull, lt, notExists } from "drizzle-orm";
import type { Db } from "../db.ts";
import {
  pmsRooms as rooms, pmsRoomRates as rates,
  pmsReservations as reservations, pmsReservationItems as items,
} from "../schema.ts";

// Both channels count confirmed, non-canceled positions. Departure is exclusive.
export function occupiedDuring(arrival: string, departure?: string) {
  return and(
    eq(reservations.status, "confirmed"),
    isNull(items.canceledAt),
    gt(items.departureDate, arrival),
    departure ? lt(items.arrivalDate, departure) : undefined,
  );
}

export function availableRoomRates(db: Pick<Db, "select">, arrival: string, departure: string) {
  const occupied = db.select({ id: items.roomId }).from(items)
    .innerJoin(reservations, eq(reservations.id, items.reservationId))
    .where(and(eq(items.roomId, rooms.id), occupiedDuring(arrival, departure)));

  return db.select({
    roomId: rooms.id, capacity: rooms.capacity, occupancy: rates.occupancy, price: rates.unitPrice,
  }).from(rooms).innerJoin(rates, eq(rooms.id, rates.roomId))
    .where(and(isNull(rooms.archivedAt), notExists(occupied), gt(rates.unitPrice, 0)))
    .orderBy(rates.unitPrice, rooms.id);
}
