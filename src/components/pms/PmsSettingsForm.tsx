import { ChannelManagerSettings, type RoomSelection } from "./ChannelManagerSettings.tsx";
import { formatEuro } from "../../lib/money.ts";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { dateFormatLabels, dateFormats, errorMessage, type DateFormat } from "../../lib/format.ts";
import type { Notice } from "../../lib/use-action.ts";
import { savePmsSettingsOptions, type getReservationFormOptions } from "../../server/functions/pms.ts";
import { Field } from "../Field.tsx";
import { formatBookingNumber, validBookingNumberFormat } from "../../lib/booking-number.ts";

type Options = Awaited<ReturnType<typeof getReservationFormOptions>>;
type ArchivedRoom = { id: string; number: string; name: string };

/** Einstellungen, die direkt das Anlegen neuer PMS-Reservierungen beeinflussen. */
export function PmsSettingsForm({
  options,
  archivedRooms,
  onRestoreRoom,
  onDone,
}: {
  options: Options;
  archivedRooms: ArchivedRoom[];
  onRestoreRoom: (roomId: string) => Promise<void>;
  onDone: (notice: Notice) => void;
}) {
  const router = useRouter();
  const save = useServerFn(savePmsSettingsOptions);
  const [defaultArticleId, setDefaultArticleId] = useState(options.defaultArticleId ?? "");
  const [dateFormat, setDateFormat] = useState<DateFormat>(options.dateFormat);
  const [scrollDays, setScrollDays] = useState(options.scrollDays);
  const [bookingNumberFormat, setBookingNumberFormat] = useState(options.bookingNumberFormat);
  const [selection, setSelection] = useState<RoomSelection>();
  const incomplete = selection && selection.roomIds.length !== selection.units;
  const [busy, setBusy] = useState(false);
  const [restoringRoomId, setRestoringRoomId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (incomplete || busy) return;
    setBusy(true);
    setError(null);
    try {
      const channelRooms = selection && { hotel: selection.hotel, listing: selection.listing, roomIds: selection.roomIds };
      await save({ data: { defaultArticleId: defaultArticleId || null, dateFormat, scrollDays, bookingNumberFormat, channelRooms } });
      await router.invalidate();
      onDone({ tone: "ok", text: "PMS-Einstellungen gespeichert." });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card contact-form" onSubmit={onSubmit} aria-label="PMS-Einstellungen">
      <p className="muted" style={{ marginTop: 0 }}>
        Der Standardartikel samt aktuellem Preis wird in jeder neuen Reservierungsposition vorausgewählt. Bestehende Reservierungen bleiben unverändert.
      </p>
      <Field label="Standardartikel">
        {(control) => (
          <select {...control} value={defaultArticleId} disabled={busy} onChange={(event) => setDefaultArticleId(event.target.value)}>
            <option value="">Kein Standardartikel</option>
            {options.articles.map((article) => (
              <option key={article.id} value={article.id}>
                {article.number ? `${article.number} · ` : ""}
                {article.description} · {formatEuro(article.unitPrice)} {article.priceIncludesTax ? "brutto" : "netto"}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Datumsformat" hint="Gilt für Datumseingaben und Datumsanzeigen im PMS.">
        {(control) => (
          <select {...control} value={dateFormat} disabled={busy} onChange={(event) => setDateFormat(event.target.value as DateFormat)}>
            {dateFormats.map((format) => (
              <option value={format} key={format}>
                {dateFormatLabels[format]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label="Scroll-Tage"
        hint="Bestimmt das Startziel im Belegungsplan relativ zu heute: 0 = heute, 10 = in zehn Tagen, −10 = vor zehn Tagen."
      >
        {(control) => (
          <input
            {...control}
            type="number"
            step="1"
            value={scrollDays}
            required
            disabled={busy}
            onChange={(event) => setScrollDays(event.currentTarget.valueAsNumber)}
          />
        )}
      </Field>
      <Field
        label="Buchungsnummernformat"
        hint={
          validBookingNumberFormat(bookingNumberFormat)
            ? `Vorschau: ${formatBookingNumber(bookingNumberFormat, 1, new Date().getFullYear())}. yyyy steht für das vierstellige, yy für das zweistellige Jahr.`
            : "Beispiele: yyyy-0001 oder pms-yy-01. Der Zahlenblock am Ende bestimmt die Stellenzahl des fortlaufenden Zählers."
        }
      >
        {(control) => (
          <input
            {...control}
            value={bookingNumberFormat}
            maxLength={50}
            required
            disabled={busy}
            onChange={(event) => setBookingNumberFormat(event.target.value)}
          />
        )}
      </Field>
      <ChannelManagerSettings rooms={options.rooms} selection={selection} onChange={setSelection} disabled={busy} />
      <section className="pms-settings-archived" aria-labelledby="pms-settings-archived-title">
        <h3 id="pms-settings-archived-title">Archivierte Zimmer</h3>
        {archivedRooms.length === 0 ? (
          <p className="muted">Keine archivierten Zimmer.</p>
        ) : (
          <ul>
            {archivedRooms.map((room) => (
              <li key={room.id}>
                <span>
                  <strong>Zimmer {room.number}</strong>
                  {room.name && <small>{room.name}</small>}
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || restoringRoomId !== null}
                  onClick={async () => {
                    setRestoringRoomId(room.id);
                    try {
                      await onRestoreRoom(room.id);
                    } finally {
                      setRestoringRoomId(null);
                    }
                  }}
                >
                  {restoringRoomId === room.id ? "Wird wiederhergestellt …" : "Wiederherstellen"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy || incomplete}>
          Speichern
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => onDone(null)}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
