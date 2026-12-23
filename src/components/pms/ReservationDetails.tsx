import { formatEuro, formatMillis } from "../../lib/money.ts";
import { sourceLabels } from "../../lib/reservation-source.ts";
import { formatDate, type DateFormat } from "../../lib/format.ts";
import type { getReservations } from "../../server/functions/pms.ts";

type Reservation = Awaited<ReturnType<typeof getReservations>>[number];

const nights = (arrival: string, departure: string) => Math.round((Date.parse(`${departure}T00:00:00Z`) - Date.parse(`${arrival}T00:00:00Z`)) / 86_400_000);

/** Schreibgeschützte Reservierungsübersicht mit den vorhandenen PMS-Aktionen. */
export function ReservationDetails({
  reservation,
  billingStatus,
  dateFormat,
  editingDisabled,
  busy,
  onEdit,
  onInvoice,
  onCancel,
}: {
  reservation: Reservation;
  billingStatus: string | null;
  dateFormat: DateFormat;
  editingDisabled: boolean;
  busy: boolean;
  onEdit: () => void;
  onInvoice: () => void;
  onCancel: () => void;
}) {
  const totalNights = reservation.items.reduce((sum, item) => sum + nights(item.arrivalDate, item.departureDate), 0);
  const total = reservation.items.reduce((sum, item) => sum + Math.round((item.quantity * item.unitPrice) / 1000), 0);
  return (
    <div className="side-dialog-stack">
      {reservation.invoiceSyncPending && (
        <div className="banner banner-warn" role="status">
          <div>
            <strong>Rechnungsentwurf noch nicht aktualisiert</strong>
            <br />
            Die Reservierung ist gespeichert. Speichere sie erneut, sobald Haben erreichbar ist.
            {reservation.invoiceSyncError && (
              <>
                <br />
                <small>{reservation.invoiceSyncError}</small>
              </>
            )}
          </div>
        </div>
      )}
      <div className="side-dialog-section-head">
        <h3>Übersicht</h3>
      </div>
      <dl className="detail-list">
        <div>
          <dt>Buchungsnummer</dt>
          <dd>{reservation.bookingNumber}</dd>
        </div>
        <div>
          <dt>Buchungsquelle</dt>
          <dd>{reservation.homepageTotal!==null?"Homepage":reservation.source === null ? "Lokal" : sourceLabels[reservation.source]}</dd>
        </div>
        <div>
          <dt>Gast</dt>
          <dd>{reservation.contactName}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{reservation.status === "canceled" ? "Storniert" : "Bestätigt"}</dd>
        </div>
        <div>
          <dt>Nächte</dt>
          <dd>{totalNights}</dd>
        </div>
        <div>
          <dt>Gesamtbetrag</dt>
          <dd>{formatEuro(total)}</dd>
        </div>
        <div>
          <dt>Rechnungsstatus</dt>
          <dd>{billingStatus ?? (reservation.invoiceId ? "Entwurf" : "Nicht berechnet")}</dd>
        </div>
        {reservation.homepageTotal!==null && <>
          <div><dt>Bestätigungsmail</dt><dd>{reservation.confirmationSentAt?"Versendet":reservation.confirmationPending?"Versand ausstehend":"Nicht versendet"}</dd></div>
          <div><dt>PayPal</dt><dd>{reservation.paypalPaidAt?
            <>Bezahlt · {formatEuro(reservation.homepageTotal)} · {reservation.paypalCapture}</>:
            reservation.paypalCapture?.startsWith("sandbox:")?"Testzahlung · Betrag noch offen":reservation.paypalStarted?"Zahlung prüfen · nicht erneut kassieren":"Keine Onlinezahlung"}</dd></div>
        </>}
      </dl>
      <div className="reservation-detail-items">
        {reservation.items.map((item) => (
          <article key={item.id}>
            <strong>
              Zimmer {item.roomNumber}
              {item.roomName ? ` · ${item.roomName}` : ""}
            </strong>
            <span>
              {item.occupancy} {item.occupancy === 1 ? "Person" : "Personen"} · {formatDate(item.arrivalDate, dateFormat)} – {formatDate(item.departureDate, dateFormat)} ·{" "}
              {nights(item.arrivalDate, item.departureDate)} Nächte
            </span>
            {item.articleDescription && (
              <span>
                {item.articleDescription} · {formatMillis(item.quantity)} × {formatEuro(item.unitPrice)}
              </span>
            )}
            {item.description && <span>{item.description}</span>}
          </article>
        ))}
      </div>
      {reservation.status === "confirmed" && (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={editingDisabled} onClick={onEdit}>
            Bearbeiten
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onInvoice}>
            {busy ? "Lade …" : reservation.invoiceId ? "Rechnung anzeigen" : "Rechnungsentwurf erstellen"}
          </button>
          <button type="button" className="btn btn-danger" onClick={onCancel}>
            Stornieren
          </button>
        </div>
      )}
    </div>
  );
}
