import { describe, expect, it } from "vitest";
import { matchingCustomer, reservationImportInputSchema } from "./reservation-imports.ts";

const contact = {
  id: "1",
  kundennummer: null,
  name: "Hotelgast",
  strasse: "Musterstraße 1",
  plz: "53111",
  ort: "Bonn",
  land: "DE",
  email: "gast@example.de",
  archived: false,
};

describe("Reservierungsimport", () => {
  it("findet bestehende Kunden unabhängig von der Schreibweise der E-Mail-Adresse", () => {
    expect(matchingCustomer([contact], " GAST@EXAMPLE.DE ")?.id).toBe("1");
  });

  it("lehnt einen Aufenthalt ohne Übernachtung ab", () => {
    expect(() =>
      reservationImportInputSchema.parse({
        sourceMessageId: "<mail-1@example.de>",
        contact: { name: "Gast", email: "gast@example.de", country: "DE" },
        item: {
          roomId: "00000000-0000-4000-8000-000000000001",
          occupancy: 1,
          articleId: null,
          unitPrice: 10000,
          arrivalDate: "2027-01-02",
          departureDate: "2027-01-02",
        },
      }),
    ).toThrow("Abreise");
  });
});
