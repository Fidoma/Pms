import { describe, expect, it } from "vitest";
import {
  duplicateLastPosition,
  nextOccupancy,
  quantityFromDates,
  roomSelectionPatch,
  type ReservationPositionDraft,
} from "./ReservationPositions.tsx";
import type { ArticleOption } from "./ArticleSelectCombobox.tsx";
import type { RoomPickerOption } from "./RoomNumberInput.tsx";

describe("Reservierungsmenge", () => {
  it("berechnet die Anzahl aus Anreise und Abreise", () => {
    expect(quantityFromDates("2027-01-01", "2027-02-01")).toBe("31");
    expect(quantityFromDates("2027-01-10", "2027-01-20")).toBe("10");
  });

  it("lässt unvollständige und umgekehrte Zeiträume leer", () => {
    expect(quantityFromDates("", "2027-01-20")).toBe("");
    expect(quantityFromDates("2027-01-20", "2027-01-10")).toBe("");
  });
});

describe("Reservierungsposition duplizieren", () => {
  it("kopiert alle Werte der letzten Position mit einem neuen Schlüssel", () => {
    const first: ReservationPositionDraft = {
      key: 7,
      roomId: "room-1",
      occupancy: "2",
      articleId: "article-1",
      unitPrice: "129,00",
      quantity: "3",
      arrivalDate: "2027-01-10",
      departureDate: "2027-01-13",
      description: "Balkon",
    };

    const result = duplicateLastPosition([first]);

    expect(result).toEqual([first, { ...first, key: 8 }]);
    expect(result[1]).not.toBe(first);
  });

  it("verändert bei 100 Positionen nichts", () => {
    const positions = Array.from({ length: 100 }, (_, index) => ({
      key: index + 1,
      roomId: "",
      occupancy: "1",
      articleId: "",
      unitPrice: "0,00",
      quantity: "1",
      arrivalDate: "2027-01-10",
      departureDate: "2027-01-11",
      description: "",
    }));

    expect(duplicateLastPosition(positions)).toBe(positions);
  });
});

describe("Zimmerauswahl", () => {
  const position: ReservationPositionDraft = {
    key: 1,
    roomId: "",
    occupancy: "2",
    articleId: "standard",
    unitPrice: "",
    quantity: "1",
    arrivalDate: "2027-01-10",
    departureDate: "2027-01-11",
    description: "",
  };
  const room: RoomPickerOption = {
    id: "room-12",
    number: "12",
    name: "Doppelzimmer",
    capacity: 2,
    rates: [
      { occupancy: 1, unitPrice: 7000 },
      { occupancy: 2, unitPrice: 9000 },
    ],
  };
  const defaultArticle = { id: "standard", unitPrice: 5000 } as ArticleOption;

  it("übernimmt Zimmer, Belegung und den passenden Zimmerpreis", () => {
    expect(roomSelectionPatch(position, room, defaultArticle, defaultArticle)).toEqual({
      roomId: "room-12",
      occupancy: "2",
      unitPrice: "90,00",
    });
  });

  it("behält bei einem abweichenden Artikel dessen Preis", () => {
    const extra = { id: "extra", unitPrice: 12500 } as ArticleOption;
    expect(roomSelectionPatch({ ...position, articleId: "extra" }, room, extra, defaultArticle).unitPrice).toBe("125,00");
  });
});

describe("Personenzahl erhöhen", () => {
  const room: RoomPickerOption = {
    id: "room-12",
    number: "12",
    name: "Doppelzimmer",
    capacity: 2,
    rates: [
      { occupancy: 1, unitPrice: 7000 },
      { occupancy: 2, unitPrice: 9000 },
    ],
  };

  it("erhöht die aktuelle Personenzahl um eins", () => {
    expect(nextOccupancy("1", room)).toBe("2");
  });

  it("überschreitet die maximale Belegung nicht", () => {
    expect(nextOccupancy("2", room)).toBe("2");
  });

  it("beginnt bei einer leeren Eingabe wieder mit einer Person", () => {
    expect(nextOccupancy("", room)).toBe("1");
  });
});
