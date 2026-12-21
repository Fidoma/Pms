import { useMemo } from "react";
import { Icon } from "../Icon.tsx";
import type { getReservations } from "../../server/functions/pms.ts";
import { PmsIcon } from "./PmsIcon.tsx";

type Reservation = Awaited<ReturnType<typeof getReservations>>[number];

const reservationReference = (id: string) => `#${id.slice(0, 8).toUpperCase()}`;

/** Zentrale Aktionen und globale Reservierungssuche des Belegungsplans. */
export function ScheduleToolbar({
  reservations,
  query,
  onQuery,
  onReservation,
  onCreateReservation,
  onCreateRoom,
  onSettings,
  onHotelStatistics,
  onTourismStatistics,
  onTerminalPayments,
  scheduleZoom,
  onScheduleZoomOut,
  onScheduleZoomIn,
  canScheduleZoomOut,
  canScheduleZoomIn,
  habenUrl,
  onLogout,
}: {
  reservations: Reservation[];
  query: string;
  onQuery: (query: string) => void;
  onReservation: (id: string) => void;
  onCreateReservation: () => void;
  onCreateRoom: () => void;
  onSettings: () => void;
  onHotelStatistics: () => void;
  onTourismStatistics: () => void;
  onTerminalPayments: () => void;
  scheduleZoom: number;
  onScheduleZoomOut: () => void;
  onScheduleZoomIn: () => void;
  canScheduleZoomOut: boolean;
  canScheduleZoomIn: boolean;
  habenUrl: string;
  onLogout?: () => void | Promise<void>;
}) {
  const results = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("de");
    if (!normalized) return [];
    return reservations
      .filter((reservation) =>
        `${reservation.contactName} ${reservation.id} ${reservationReference(reservation.id)}`.toLocaleLowerCase("de").includes(normalized),
      )
      .slice(0, 8);
  }, [query, reservations]);

  return (
    <div className="schedule-toolbar" aria-label="PMS-Aktionen">
      <div className="schedule-toolbar-actions">
        <button type="button" className="btn btn-primary" aria-label="+ Reservierung" title="Reservierung anlegen" onClick={onCreateReservation}>
          <Icon name="calendar" size={17} />
        </button>
        <button type="button" className="btn" aria-label="+ Zimmer" title="Zimmer anlegen" onClick={onCreateRoom}>
          <PmsIcon name="room" size={17} />
        </button>
        <button type="button" className="btn" aria-label="Hotelstatistik" title="Hotelstatistik" onClick={onHotelStatistics}>
          <Icon name="overview" size={17} />
        </button>
        <button type="button" className="btn" aria-label="Tourismusstatistik" title="Tourismusstatistik" onClick={onTourismStatistics}>
          <Icon name="reports" size={17} />
        </button>
        <button type="button" className="btn" aria-label="Terminalzahlungen" title="Terminalzahlungen" onClick={onTerminalPayments}>
          <Icon name="receipt" size={17} />
        </button>
        <a className="btn" href={habenUrl} target="_blank" rel="noreferrer" aria-label="Haben öffnen" title="Haben öffnen">
          <Icon name="external" size={17} />
        </a>
        {onLogout && (
          <button type="button" className="btn" aria-label="Abmelden" title="Abmelden" onClick={onLogout}>
            <Icon name="logout" size={17} />
          </button>
        )}
      </div>
      <div className="schedule-search">
        <label className="visually-hidden" htmlFor="schedule-search">
          Reservierungen suchen
        </label>
        <PmsIcon name="search" size={16} />
        <input
          id="schedule-search"
          type="search"
          value={query}
          placeholder="Gast oder Reservierungsnummer …"
          autoComplete="off"
          onChange={(event) => onQuery(event.target.value)}
        />
        {query.trim() && (
          <div className="schedule-search-results" role="listbox" aria-label="Gefundene Reservierungen">
            {results.length === 0 ? (
              <div className="muted small">Keine Reservierung gefunden.</div>
            ) : (
              results.map((reservation) => (
                <button
                  type="button"
                  role="option"
                  aria-selected="false"
                  key={reservation.id}
                  onClick={() => {
                    onQuery("");
                    onReservation(reservation.id);
                  }}
                >
                  <strong>{reservation.contactName}</strong>
                  <span>
                    {reservationReference(reservation.id)} · {reservation.items.map((item) => item.roomNumber).join(", ")}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
      <div className="schedule-toolbar-view">
        <button type="button" className="btn schedule-settings" aria-label="Einstellungen" title="PMS-Einstellungen" onClick={onSettings}>
          <Icon name="settings" size={17} />
        </button>
        <div className="schedule-zoom" role="group" aria-label="Belegungsplan zoomen">
          <button type="button" className="btn" aria-label="Belegungsplan verkleinern" title="Verkleinern" disabled={!canScheduleZoomOut} onClick={onScheduleZoomOut}>
            <Icon name="minus" size={16} />
          </button>
          <output aria-live="polite" title="Aktueller Zoom">{scheduleZoom}%</output>
          <button type="button" className="btn" aria-label="Belegungsplan vergrößern" title="Vergrößern" disabled={!canScheduleZoomIn} onClick={onScheduleZoomIn}>
            <Icon name="plus" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

export { reservationReference };
