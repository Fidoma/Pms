import { describe, expect, it } from "vitest";
import { pmsInvoicePeriod } from "./billing.ts";
import { defaultScheduleRange } from "./schedule.ts";

describe("PMS-Rechnungszeitraum", () => {
  it("zeigt das Jahr nur am Abreisedatum", () => {
    expect(pmsInvoicePeriod("2026-12-08", "2026-12-10")).toBe("08.12 – 10.12.2026");
  });

  it("verwendet bei einem Jahreswechsel das Jahr der Abreise", () => {
    expect(pmsInvoicePeriod("2026-12-30", "2027-01-02")).toBe("30.12 – 02.01.2027");
  });
});

describe("Standardzeitraum des Belegungsplans", () => {
  it("legt den geladenen Zeitraum um das konfigurierte Scroll-Ziel", () => {
    expect(defaultScheduleRange("2026-12-20", 10)).toEqual({ startDate: "2026-11-28", endDate: "2027-02-26" });
    expect(defaultScheduleRange("2026-12-20", -10)).toEqual({ startDate: "2026-11-08", endDate: "2027-02-06" });
  });
});
