import { useEffect, useRef, useState, type CSSProperties } from "react";
import { addDays } from "../../lib/money.ts";
import { bookingSources, sourceLabels } from "../../lib/reservation-source.ts";
import type { ReservationScheduleData, ScheduleEvent, ScheduleRoom } from "../../server/pms/index.ts";
import { loadDayPilot, type DayPilotApi, type DayPilotSchedulerInstance } from "./daypilot-loader.ts";

export interface ScheduleSelection {
  roomId: string;
  arrivalDate: string;
  departureDate: string;
}

/** DayPilot liefert das Ende einer Markierung exklusiv; im Reservierungsformular wird der markierte letzte Tag angezeigt. */
export function selectedScheduleRange(roomId: string, startDate: string, exclusiveEndDate: string): ScheduleSelection {
  const inclusiveEndDate = addDays(exclusiveEndDate, -1);
  return {
    roomId: roomId.replace(/^room-/, ""),
    arrivalDate: startDate,
    // Eine einzelne markierte Zelle bleibt eine gültige Übernachtung statt eines Zeitraums von null Tagen.
    departureDate: inclusiveEndDate > startDate ? inclusiveEndDate : exclusiveEndDate,
  };
}

export const scheduleScrollDate = (today: string, scrollDays: number) => addDays(today, scrollDays);

export function scheduleZoomDimensions(zoom: number) {
  const factor = zoom / 100;
  return {
    cellWidth: Math.round(90 * factor),
    eventHeight: Math.round(56 * factor),
    rowHeaderWidth: Math.round(72 * factor),
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function dayPilotResources(rooms: ScheduleRoom[]) {
  return rooms.map((room) => ({
    id: `room-${room.id}`,
    name: room.number,
    html: `<span class="reservation-room-header"><span>${escapeHtml(room.number)}</span>${room.archived ? '<span class="reservation-room-archived" title="Archiviert" aria-label="Archiviert"></span>' : ""}</span>`,
  }));
}

export function sourceLogo(source: ScheduleEvent["source"]) {
  if (source !== bookingSources.booking && source !== bookingSources.airbnb) return "";
  const icon = source === bookingSources.booking ? "booking" : "airbnb";
  return `<img class="reservation-source-logo" src="/channels/${icon}.svg" alt="${sourceLabels[source]}" draggable="false">`;
}

export function dayPilotEvents(events: ScheduleEvent[]) {
  return events.map((event) => ({
    id: `reservation-item-${event.id}`,
    reservationId: event.reservationId,
    resource: `room-${event.roomId}`,
    start: `${event.arrivalDate}T14:00:00`,
    end: `${event.departureDate}T11:00:00`,
    text: event.contactName,
    bookingSource: event.source,
    status: event.reservationStatusLabel,
    billingStatus: event.billingStatusLabel,
    billingClass: event.billingStatus === "paid" ? "paid" : "open",
    invoiceNumber: event.invoiceNumber,
    cssClass: `reservation-event-${event.reservationStatus}`,
  }));
}

function schedulerConfig(
  DayPilot: DayPilotApi,
  data: ReservationScheduleData,
  onEvent: (reservationId: string) => void,
  onSelect: (selection: ScheduleSelection) => void,
  onRoom: (roomId: string) => void,
  zoom: number,
): Record<string, unknown> {
  const dimensions = scheduleZoomDimensions(zoom);
  return {
    locale: "de-de",
    startDate: data.startDate,
    days: data.days,
    scale: "Day",
    cornerHtml: "",
    cellWidthSpec: "Fixed",
    cellWidth: dimensions.cellWidth,
    timeHeaders: [
      { groupBy: "Month", format: "MMMM yyyy" },
      { groupBy: "Day", format: "ddd d" },
    ],
    resources: dayPilotResources(data.rooms),
    events: dayPilotEvents(data.events),
    eventHeight: dimensions.eventHeight,
    eventTextWrappingEnabled: false,
    durationBarVisible: false,
    rowHeaderWidth: dimensions.rowHeaderWidth,
    useEventBoxes: "Never",
    eventMoveHandling: "Disabled",
    eventResizeHandling: "Disabled",
    eventDeleteHandling: "Disabled",
    timeRangeSelectedHandling: "Enabled",
    onEventClicked: (args: { e: { data: { reservationId: string } } }) => onEvent(args.e.data.reservationId),
    rowClickHandling: "Enabled",
    onRowClicked: (args: { row: { id?: string; data?: { id?: string } } }) => onRoom(String(args.row.data?.id ?? args.row.id ?? "").replace(/^room-/, "")),
    onBeforeCellRender: (args: { cell: { start: { getDayOfWeek(): number }; cssClass?: string } }) => {
      const day = args.cell.start.getDayOfWeek();
      if (day === 0 || day === 6) args.cell.cssClass = "reservation-scheduler-weekend";
    },
    onBeforeTimeHeaderRender: (args: {
      header: { level: number; start: { toString(format: string): string }; cssClass?: string; html?: string; text: string };
    }) => {
      if (args.header.level !== 1) return;
      const day = args.header.start.toString("yyyy-MM-dd");
      if (day !== DayPilot.Date.today().toString("yyyy-MM-dd")) return;
      args.header.cssClass = "reservation-scheduler-today-header";
      args.header.html = `<span class="reservation-scheduler-today-label"><span class="reservation-scheduler-today-dot" title="Heute" aria-hidden="true"></span>${escapeHtml(args.header.text)}</span>`;
    },
    onBeforeEventRender: (args: {
      data: {
        text: string;
        bookingSource: ScheduleEvent["source"];
        status: string;
        billingStatus: string;
        billingClass: string;
        invoiceNumber: string | null;
        html?: string;
        toolTip?: string;
        areas?: unknown[];
      };
    }) => {
      const invoice = args.data.invoiceNumber ? ` #${args.data.invoiceNumber}` : "";
      const source = args.data.bookingSource;
      const logo = sourceLogo(source);
      const channel = logo && source ? ` · ${sourceLabels[source]}` : "";
      args.data.toolTip = `${args.data.text}${channel}\n${args.data.status}\n${args.data.billingStatus}${invoice}`;
      args.data.html = `<div class="reservation-event-content"><strong>${logo}${escapeHtml(args.data.text)}</strong><span>${escapeHtml(`${args.data.status} · ${args.data.billingStatus}${invoice}`)}</span></div>`;
      args.data.areas = [
        {
          left: 0,
          right: 0,
          top: 0,
          height: 5,
          cssClass: `reservation-billing-stripe reservation-billing-stripe-${args.data.billingClass}`,
          toolTip: `${args.data.billingStatus}${invoice}`,
        },
      ];
    },
    onTimeRangeSelected: (args: { resource: string; start: { toString(format: string): string }; end: { toString(format: string): string } }) => {
      onSelect(selectedScheduleRange(String(args.resource), args.start.toString("yyyy-MM-dd"), args.end.toString("yyyy-MM-dd")));
    },
  };
}

export function ReservationSchedule({
  data,
  onEvent,
  onSelect,
  onRoom,
  scrollDays,
  zoom,
}: {
  data: ReservationScheduleData;
  onEvent: (reservationId: string) => void;
  onSelect: (selection: ScheduleSelection) => void;
  onRoom: (roomId: string) => void;
  scrollDays: number;
  zoom: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const scheduler = useRef<DayPilotSchedulerInstance | null>(null);
  const latestData = useRef(data);
  const latestScrollDays = useRef(scrollDays);
  const latestZoom = useRef(zoom);
  const handlers = useRef({ onEvent, onSelect, onRoom });
  const [error, setError] = useState<string | null>(null);
  latestData.current = data;
  latestScrollDays.current = scrollDays;
  latestZoom.current = zoom;
  handlers.current = { onEvent, onSelect, onRoom };

  const roomVersion = data.rooms.map((room) => `${room.id}:${room.number}:${room.archived}`).join("|");

  useEffect(() => {
    let active = true;
    setError(null);
    void loadDayPilot()
      .then((DayPilot) => {
        if (!active || !container.current) return;
        scheduler.current?.dispose?.();
        container.current.replaceChildren();
        const instance = new DayPilot.Scheduler(
          container.current,
          schedulerConfig(
            DayPilot,
            latestData.current,
            (reservationId) => handlers.current.onEvent(reservationId),
            (selection) => {
              handlers.current.onSelect(selection);
              instance.clearSelection();
            },
            (roomId) => handlers.current.onRoom(roomId),
            latestZoom.current,
          ),
        );
        scheduler.current = instance;
        instance.init();
        instance.scrollTo(scheduleScrollDate(DayPilot.Date.today().toString("yyyy-MM-dd"), latestScrollDays.current));
      })
      .catch(() => active && setError("Der grafische Belegungsplan konnte nicht geladen werden."));
    return () => {
      active = false;
      scheduler.current?.dispose?.();
      scheduler.current = null;
      container.current?.replaceChildren();
    };
  }, []);

  useEffect(() => {
    scheduler.current?.update({ events: dayPilotEvents(data.events) });
  }, [data.events]);

  useEffect(() => {
    scheduler.current?.update({
      startDate: data.startDate,
      days: data.days,
      resources: dayPilotResources(data.rooms),
    });
  }, [data.startDate, data.days, roomVersion]);

  useEffect(() => {
    void loadDayPilot().then((DayPilot) => {
      scheduler.current?.scrollTo(scheduleScrollDate(DayPilot.Date.today().toString("yyyy-MM-dd"), scrollDays));
    });
  }, [scrollDays]);

  useEffect(() => {
    scheduler.current?.update(scheduleZoomDimensions(zoom));
  }, [zoom]);

  const zoomStyle = { "--schedule-zoom": zoom / 100 } as CSSProperties;

  return (
    <>
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="reservation-scheduler-card" style={zoomStyle}>
        <div ref={container} aria-label="Belegungsplan" />
      </div>
    </>
  );
}
