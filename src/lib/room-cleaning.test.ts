import { describe, expect, it } from "vitest";
import { dirtyRoomIdsForDepartures } from "./room-cleaning.ts";

describe("Zimmerreinigung bei Abreise", () => {
  it("liefert Zimmer heutiger, nicht stornierter Abreisen ohne Duplikate", () => {
    expect(
      dirtyRoomIdsForDepartures([
        { roomId: "zimmer-101", reservationStatus: "confirmed" },
        { roomId: "zimmer-101", reservationStatus: "confirmed" },
        { roomId: "zimmer-102", reservationStatus: "canceled" },
        { roomId: "zimmer-103", reservationStatus: "confirmed" },
      ]),
    ).toEqual(["zimmer-101", "zimmer-103"]);
  });
});
