import { describe, expect, it } from "vitest";
import { parseContactAddress } from "../lib/contact-address.ts";

describe("Schnellanlage eines Kunden", () => {
  it("liest Firmenname, Straße sowie PLZ und Ort aus drei Zeilen", () => {
    expect(parseContactAddress("Musterfirma GmbH\nMusterstraße 1\n12345 Musterstadt")).toEqual({
      name: "Musterfirma GmbH",
      strasse: "Musterstraße 1",
      plz: "12345",
      ort: "Musterstadt",
    });
  });

  it("ignoriert Leerzeilen und erhält mehrteilige Ortsnamen", () => {
    expect(parseContactAddress(" Firma AG \n\n Hauptstraße 5 \n 12345 Bad Neustadt ")).toEqual({
      name: "Firma AG",
      strasse: "Hauptstraße 5",
      plz: "12345",
      ort: "Bad Neustadt",
    });
  });
});
