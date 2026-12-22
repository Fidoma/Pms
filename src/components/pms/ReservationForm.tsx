import { formatEuroInput, formatMillis, parseEuro, parseMillis } from "../../lib/money.ts";
import { bookingSources, sourceLabels, type BookingSource } from "../../lib/reservation-source.ts";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../lib/format.ts";
import type { Notice } from "../../lib/use-action.ts";
import { saveReservation, type getReservationFormOptions, type getReservations } from "../../server/functions/pms.ts";
import { NewContactDialog } from "../NewContactDialog.tsx";
import { CustomerCombobox, type CustomerOption } from "../CustomerCombobox.tsx";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { quantityFromDates, ReservationPositions, type ReservationPositionDraft } from "./ReservationPositions.tsx";

type Reservation = Awaited<ReturnType<typeof getReservations>>[number];
type Options = Awaited<ReturnType<typeof getReservationFormOptions>>;

export function ReservationForm({
  reservation,
  options,
  prefill,
  inDialog = false,
  onDone,
}: {
  reservation: Reservation | null;
  options: Options;
  prefill?: Partial<Pick<ReservationPositionDraft, "roomId" | "arrivalDate" | "departureDate">>;
  inDialog?: boolean;
  onDone: (notice: Notice) => void;
}) {
  const router = useRouter();
  const save = useServerFn(saveReservation);
  const defaultArticle = options.articles.find((article) => article.id === options.defaultArticleId);
  const [contactId, setContactId] = useState(reservation?.contactId ?? "");
  const [source, setSource] = useState<BookingSource | null>(reservation?.source ?? null);
  const [bookingNumber, setBookingNumber] = useState(reservation?.bookingNumber ?? "");
  const channelBooking = source === bookingSources.booking || source === bookingSources.airbnb;
  const [contacts, setContacts] = useState<CustomerOption[]>(options.contacts);
  const [newContactName, setNewContactName] = useState<string | null>(null);
  const [positions, setPositions] = useState<ReservationPositionDraft[]>(() =>
    reservation
      ? reservation.items.map((item, index) => ({
          key: index + 1,
          roomId: item.roomId,
          occupancy: String(item.occupancy),
          articleId: item.articleId ?? "",
          unitPrice: formatEuroInput(item.unitPrice),
          quantity: formatMillis(item.quantity),
          arrivalDate: item.arrivalDate,
          departureDate: item.departureDate,
          description: item.description,
        }))
      : [
          {
            key: 1,
            roomId: prefill?.roomId ?? "",
            occupancy: "1",
            articleId: defaultArticle?.id ?? "",
            unitPrice: (() => {
              const room = options.rooms.find((candidate) => candidate.id === prefill?.roomId);
              const rate = room?.rates.find((candidate) => candidate.occupancy === 1);
              return rate ? formatEuroInput(rate.unitPrice) : defaultArticle ? formatEuroInput(defaultArticle.unitPrice) : "";
            })(),
            quantity: quantityFromDates(prefill?.arrivalDate ?? "", prefill?.departureDate ?? ""),
            arrivalDate: prefill?.arrivalDate ?? "",
            departureDate: prefill?.departureDate ?? "",
            description: "",
          },
        ],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalidPosition = positions.findIndex((position) => position.departureDate <= position.arrivalDate);
    if (invalidPosition >= 0) {
      setError(`In Position ${invalidPosition + 1} muss die Abreise nach der Anreise liegen.`);
      return;
    }
    const invalidPrice = positions.findIndex((position) => {
      const price = parseEuro(position.unitPrice);
      return price === null || price < 0;
    });
    if (invalidPrice >= 0) {
      setError(`In Position ${invalidPrice + 1} muss der Preis ein gültiger, nicht negativer Betrag sein.`);
      return;
    }
    const invalidOccupancy = positions.findIndex((position) => {
      const occupancy = Number(position.occupancy);
      const room = options.rooms.find((candidate) => candidate.id === position.roomId);
      const configuredOccupancies = room?.rates.map((rate) => rate.occupancy) ?? [];
      return (
        !Number.isInteger(occupancy) ||
        occupancy < 1 ||
        !room ||
        (configuredOccupancies.length > 0 ? !configuredOccupancies.includes(occupancy) : occupancy > room.capacity)
      );
    });
    if (invalidOccupancy >= 0) {
      setError(`In Position ${invalidOccupancy + 1} ist für die Personenzahl kein Zimmerpreis hinterlegt.`);
      return;
    }
    const invalidQuantity = positions.findIndex((position) => {
      const quantity = parseMillis(position.quantity);
      return quantity === null || quantity <= 0;
    });
    if (invalidQuantity >= 0) {
      setError(`In Position ${invalidQuantity + 1} muss die Anzahl größer als null sein.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save({
        data: {
          id: reservation?.id ?? null,
          reservation: {
            contactId,
            source,
            bookingNumber: channelBooking ? bookingNumber.trim() || undefined : undefined,
            items: positions.map(({ roomId, occupancy, articleId, unitPrice, quantity, arrivalDate, departureDate, description }) => ({
              roomId,
              occupancy: Number(occupancy),
              articleId: articleId || null,
              unitPrice: parseEuro(unitPrice)!,
              quantity: parseMillis(quantity)!,
              arrivalDate,
              departureDate,
              description: description.trim(),
            })),
          },
        },
      });
      await router.invalidate();
      onDone({ tone: "ok", text: reservation ? "Reservierung gespeichert." : "Reservierung angelegt." });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const formName = reservation ? "Reservierung bearbeiten" : "Neue Reservierung";
  return (
    <>
      <NewContactDialog
        rolle="kunde"
        name={newContactName}
        onSaved={(saved) => {
          setContacts((current) => [{ ...saved, isCustomer: true }, ...current.filter((contact) => contact.id !== saved.id)]);
          setContactId(saved.id);
        }}
        onPickExisting={setContactId}
        onClose={() => setNewContactName(null)}
      />
      <form className={`card reservation-form${inDialog ? " contact-form" : ""}`} onSubmit={onSubmit} aria-label={formName}>
        <h2 style={{ margin: 0, fontSize: 16 }}>{formName}</h2>
        <div className="form-row">
          <Field label="Kunde">
            {(control) => (
              <div className="customer-input-with-add">
                <CustomerCombobox
                  {...control}
                  contacts={contacts}
                  contactId={contactId}
                  disabled={busy}
                  onChoose={setContactId}
                  onCreate={setNewContactName}
                />
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label="Neuen Kunden anlegen"
                  aria-haspopup="dialog"
                  disabled={busy}
                  onClick={() => setNewContactName("")}
                >
                  <Icon name="plus" size={18} />
                </button>
              </div>
            )}
          </Field>
          <input type="hidden" name="contactId" value={contactId} />
          <Field label="Buchungsquelle">
            {(control) => (
              <select {...control} value={source ?? ""} disabled={busy}
                onChange={event => setSource(event.target.value ? Number(event.target.value) as BookingSource : null)}>
                <option value="">Lokal</option>
                {Object.entries(sourceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            )}
          </Field>
          {channelBooking && (
            <Field label="Buchungsnummer">
              {(control) => <input {...control} value={bookingNumber} maxLength={200} disabled={busy}
                placeholder="Automatisch vergeben" onChange={event => setBookingNumber(event.target.value)} />}
            </Field>
          )}
          <ReservationPositions
            positions={positions}
            rooms={options.rooms}
            articles={options.articles}
            defaultArticle={defaultArticle}
            dateFormat={options.dateFormat}
            disabled={busy}
            onChange={setPositions}
          />
        </div>
        {error && (
          <div className="banner banner-danger" role="alert">
            {error}
          </div>
        )}
        <div className={`actions${inDialog ? " form-footer" : ""}`}>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {reservation ? "Speichern" : "Anlegen"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => onDone(null)}>
            Abbrechen
          </button>
        </div>
      </form>
    </>
  );
}
