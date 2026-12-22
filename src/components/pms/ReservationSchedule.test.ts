import { describe, expect, it } from "vitest";
import { dayPilotEvents, dayPilotResources, scheduleScrollDate, scheduleZoomDimensions, selectedScheduleRange, sourceLogo } from "./ReservationSchedule.tsx";

describe("DayPilot-Mapping", () => {
  it("zeigt nur bei Booking.com und Airbnb ein Logo", () => {
    expect(sourceLogo(1)).toContain('src="/channels/booking.svg" alt="Booking.com"');
    expect(sourceLogo(2)).toContain('src="/channels/airbnb.svg" alt="Airbnb"');
    expect(sourceLogo(null)).toBe("");
    expect(sourceLogo(3)).toBe("");
  });
  it("bildet Zimmer und archivierte Kennzeichnung ab und escaped fremde Texte", () => {
    expect(dayPilotResources([{ id: "zimmer", number: "<101>", name: "", archived: true }])).toEqual([
      {
        id: "room-zimmer",
        name: "<101>",
        html: '<span class="reservation-room-header"><span>&lt;101&gt;</span><span class="reservation-room-archived" title="Archiviert" aria-label="Archiviert"></span></span>',
      },
    ]);
  });

  it("setzt die visuellen Check-in- und Check-out-Zeiten und Statusklassen", () => {
    expect(
      dayPilotEvents([
        {
          id: "position",
          source: 1,
          reservationId: "reservierung",
          roomId: "zimmer",
          arrivalDate: "2027-01-10",
          departureDate: "2027-01-12",
          contactName: "Gast",
          reservationStatus: "confirmed",
          reservationStatusLabel: "Bestätigt",
          billingStatus: "paid",
          billingStatusLabel: "Bezahlt",
          invoiceNumber: "2027-1",
        },
      ]),
    ).toMatchObject([
      {
        id: "reservation-item-position",
        bookingSource: 1,
        reservationId: "reservierung",
        resource: "room-zimmer",
        start: "2027-01-10T14:00:00",
        end: "2027-01-12T11:00:00",
        billingClass: "paid",
        cssClass: "reservation-event-confirmed",
      },
    ]);
  });

  it("zieht vom exklusiven Ende einer mehrtägigen Markierung einen Tag ab", () => {
    expect(selectedScheduleRange("room-zimmer", "2027-01-20", "2027-01-26")).toEqual({
      roomId: "zimmer",
      arrivalDate: "2027-01-20",
      departureDate: "2027-01-25",
    });
  });

  it("behält eine einzelne markierte Nacht als gültigen Zeitraum", () => {
    expect(selectedScheduleRange("room-zimmer", "2027-01-20", "2027-01-21")).toEqual({
      roomId: "zimmer",
      arrivalDate: "2027-01-20",
      departureDate: "2027-01-21",
    });
  });

  it("berechnet das Scroll-Zieldatum relativ zu heute", () => {
    expect(scheduleScrollDate("2026-12-20", 0)).toBe("2026-12-20");
    expect(scheduleScrollDate("2026-12-20", 10)).toBe("2026-12-30");
    expect(scheduleScrollDate("2026-12-20", -10)).toBe("2026-12-10");
  });

  it("skaliert die Abmessungen ausschließlich für den Belegungsplan", () => {
    expect(scheduleZoomDimensions(100)).toEqual({ cellWidth: 90, eventHeight: 56, rowHeaderWidth: 72 });
    expect(scheduleZoomDimensions(60)).toEqual({ cellWidth: 54, eventHeight: 34, rowHeaderWidth: 43 });
    expect(scheduleZoomDimensions(140)).toEqual({ cellWidth: 126, eventHeight: 78, rowHeaderWidth: 101 });
  });
});
