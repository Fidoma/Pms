export interface DepartureRoom {
  roomId: string;
  reservationStatus: "confirmed" | "canceled";
}

/** Liefert jedes Zimmer einer nicht stornierten Abreise genau einmal. */
export function dirtyRoomIdsForDepartures(departures: DepartureRoom[]): string[] {
  return [...new Set(departures.filter((departure) => departure.reservationStatus !== "canceled").map((departure) => departure.roomId))];
}
