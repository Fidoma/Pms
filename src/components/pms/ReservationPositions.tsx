import type { ArticleOption } from "./ArticleSelectCombobox.tsx";
import type { DateFormat } from "../../lib/format.ts";
import { useState } from "react";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { ArticleSelectCombobox } from "./ArticleSelectCombobox.tsx";
import { PriceKeypadDialog } from "./PriceKeypadDialog.tsx";
import { FormattedDateInput } from "./FormattedDateInput.tsx";
import { RoomNumberInput, type RoomPickerOption } from "./RoomNumberInput.tsx";

export interface ReservationPositionDraft {
  key: number;
  roomId: string;
  occupancy: string;
  articleId: string;
  unitPrice: string;
  quantity: string;
  arrivalDate: string;
  departureDate: string;
  description: string;
}

const euroInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

function standardPrice(room: RoomPickerOption | undefined, occupancy: number, fallback?: ArticleOption): string {
  const rate = room?.rates.find((candidate) => candidate.occupancy === occupancy);
  return rate ? euroInput(rate.unitPrice) : fallback ? euroInput(fallback.unitPrice) : "";
}

function roomOccupancies(room: RoomPickerOption | undefined): number[] {
  if (!room) return [1];
  const configured = room.rates.map((rate) => rate.occupancy).sort((left, right) => left - right);
  return configured.length > 0 ? configured : Array.from({ length: room.capacity }, (_, index) => index + 1);
}

export function nextOccupancy(occupancy: string, room: RoomPickerOption | undefined): string {
  const maximum = room ? Math.max(room.capacity, ...roomOccupancies(room)) : 1;
  const current = Number(occupancy);
  return String(Math.min(Number.isInteger(current) && current >= 1 ? current + 1 : 1, maximum));
}

export function roomSelectionPatch(
  position: ReservationPositionDraft,
  room: RoomPickerOption | undefined,
  article: ArticleOption | undefined,
  defaultArticle: ArticleOption | undefined,
): Pick<ReservationPositionDraft, "roomId" | "occupancy" | "unitPrice"> {
  const currentOccupancy = Number(position.occupancy);
  const occupancies = roomOccupancies(room);
  const occupancy = occupancies.includes(currentOccupancy) ? currentOccupancy : occupancies[0]!;
  return {
    roomId: room?.id ?? "",
    occupancy: String(occupancy),
    unitPrice: article && article.id !== defaultArticle?.id ? euroInput(article.unitPrice) : standardPrice(room, occupancy, defaultArticle),
  };
}

export function quantityFromDates(arrivalDate: string, departureDate: string): string {
  if (!arrivalDate || !departureDate) return "";
  const days = Math.round((Date.parse(`${departureDate}T00:00:00Z`) - Date.parse(`${arrivalDate}T00:00:00Z`)) / 86_400_000);
  return days > 0 ? String(days) : "";
}

export function duplicateLastPosition(positions: ReservationPositionDraft[]): ReservationPositionDraft[] {
  const last = positions.at(-1);
  if (!last || positions.length >= 100) return positions;

  return [
    ...positions,
    {
      ...last,
      key: Math.max(0, ...positions.map((position) => position.key)) + 1,
    },
  ];
}

/** Dynamische Aufenthaltspositionen nach dem Interaktionsmuster der Rechnungspositionen. */
export function ReservationPositions({
  positions,
  rooms,
  articles,
  defaultArticle,
  dateFormat,
  disabled,
  onChange,
}: {
  positions: ReservationPositionDraft[];
  rooms: RoomPickerOption[];
  articles: ArticleOption[];
  defaultArticle?: ArticleOption;
  dateFormat: DateFormat;
  disabled: boolean;
  onChange: (positions: ReservationPositionDraft[]) => void;
}) {
  const [pricePositionKey, setPricePositionKey] = useState<number | null>(null);
  const pricePosition = positions.find((position) => position.key === pricePositionKey);

  function update(key: number, patch: Partial<ReservationPositionDraft>) {
    onChange(positions.map((position) => (position.key === key ? { ...position, ...patch } : position)));
  }

  function selectRoom(position: ReservationPositionDraft, room: RoomPickerOption | null) {
    update(
      position.key,
      roomSelectionPatch(position, room ?? undefined, articles.find((article) => article.id === position.articleId), defaultArticle),
    );
  }

  function add() {
    const last = positions[positions.length - 1];
    onChange([
      ...positions,
      {
        key: Math.max(0, ...positions.map((position) => position.key)) + 1,
        roomId: "",
        occupancy: "1",
        articleId: defaultArticle?.id ?? "",
        unitPrice: standardPrice(undefined, 1, defaultArticle),
        quantity: quantityFromDates(last?.arrivalDate ?? "", last?.departureDate ?? ""),
        arrivalDate: last?.arrivalDate ?? "",
        departureDate: last?.departureDate ?? "",
        description: "",
      },
    ]);
  }

  function duplicateLast() {
    onChange(duplicateLastPosition(positions));
  }

  return (
    <section className="reservation-positions" aria-labelledby="reservation-positions-heading">
      <h3 id="reservation-positions-heading">Positionen</h3>
      <div className="reservation-position-row head" aria-hidden="true">
        <div>Artikel</div>
        <div>Anreise</div>
        <div>Abreise</div>
        <div>Anzahl</div>
        <div>Zimmer</div>
        <div>Personen</div>
        <div>Preis</div>
        <div>Beschreibung</div>
        <div />
      </div>
      {positions.map((position, index) => (
        <div className="reservation-position-row" key={position.key}>
          <Field label={<span className="reservation-position-label">Artikel</span>}>
            {() => (
              <ArticleSelectCombobox
                label={`Artikel Position ${index + 1}`}
                articleId={position.articleId}
                articles={articles}
                disabled={disabled}
                onPick={(article) =>
                  update(position.key, {
                    articleId: article?.id ?? "",
                    ...(article
                      ? {
                          unitPrice:
                            article.id === defaultArticle?.id
                              ? standardPrice(rooms.find((room) => room.id === position.roomId), Number(position.occupancy), article)
                              : euroInput(article.unitPrice),
                        }
                      : {}),
                  })
                }
              />
            )}
          </Field>
          <Field label={<span className="reservation-position-label">Anreise</span>}>
            {(control) => (
              <FormattedDateInput
                control={control}
                label={`Anreise Position ${index + 1}`}
                value={position.arrivalDate}
                format={dateFormat}
                disabled={disabled}
                onChange={(arrivalDate) => {
                  update(position.key, { arrivalDate, quantity: quantityFromDates(arrivalDate, position.departureDate) });
                }}
              />
            )}
          </Field>
          <Field label={<span className="reservation-position-label">Abreise</span>}>
            {(control) => (
              <FormattedDateInput
                control={control}
                label={`Abreise Position ${index + 1}`}
                value={position.departureDate}
                format={dateFormat}
                disabled={disabled}
                onChange={(departureDate) => {
                  update(position.key, { departureDate, quantity: quantityFromDates(position.arrivalDate, departureDate) });
                }}
              />
            )}
          </Field>
          <Field label={<span className="reservation-position-label">Anzahl</span>}>
            {(control) => (
              <input
                {...control}
                aria-label={`Anzahl Position ${index + 1}`}
                inputMode="decimal"
                value={position.quantity}
                required
                disabled={disabled}
                onChange={(event) => update(position.key, { quantity: event.target.value })}
              />
            )}
          </Field>
          <Field label={<span className="reservation-position-label">Zimmer</span>}>
            {(control) => (
              <RoomNumberInput
                control={control}
                label={`Zimmer Position ${index + 1}`}
                position={index + 1}
                rooms={rooms}
                roomId={position.roomId}
                disabled={disabled}
                onPick={(room) => selectRoom(position, room)}
              />
            )}
          </Field>
          <Field label={<span className="reservation-position-label">Personen</span>}>
            {(control) => {
              const room = rooms.find((candidate) => candidate.id === position.roomId);
              const maximumOccupancy = room ? Math.max(room.capacity, ...roomOccupancies(room)) : 1;
              const article = articles.find((candidate) => candidate.id === position.articleId);

              function changeOccupancy(occupancy: string) {
                update(position.key, {
                  occupancy,
                  unitPrice:
                    article && article.id !== defaultArticle?.id
                      ? euroInput(article.unitPrice)
                      : standardPrice(room, Number(occupancy), defaultArticle),
                });
              }

              return (
                <div className="occupancy-input">
                  <input
                    {...control}
                    type="number"
                    aria-label={`Personen Position ${index + 1}`}
                    inputMode="numeric"
                    min={1}
                    max={maximumOccupancy}
                    step={1}
                    value={position.occupancy}
                    required
                    disabled={disabled || !room}
                    onChange={(event) => changeOccupancy(event.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={`Personen in Position ${index + 1} um eins erhöhen`}
                    disabled={disabled || !room || Number(position.occupancy) >= maximumOccupancy}
                    onClick={() => changeOccupancy(nextOccupancy(position.occupancy, room))}
                  >
                    <Icon name="plus" size={17} />
                  </button>
                </div>
              );
            }}
          </Field>
          <Field label={<span className="reservation-position-label">Preis</span>}>
            {(control) => (
              <div className="price-input">
                <input
                  {...control}
                  aria-label={`Preis Position ${index + 1} in Euro`}
                  inputMode="decimal"
                  value={position.unitPrice}
                  required
                  disabled={disabled}
                  onChange={(event) => update(position.key, { unitPrice: event.target.value })}
                />
                <button
                  type="button"
                  className="price-keypad-trigger"
                  aria-label={`Preis Position ${index + 1} über Zahlenfeld eingeben`}
                  aria-haspopup="dialog"
                  disabled={disabled}
                  onClick={() => setPricePositionKey(position.key)}
                >
                  <Icon name="calculator" size={17} />
                </button>
              </div>
            )}
          </Field>
          <Field label={<span className="reservation-position-label">Beschreibung</span>}>
            {(control) => (
              <input
                {...control}
                aria-label={`Beschreibung Position ${index + 1} (optional)`}
                value={position.description}
                maxLength={2000}
                placeholder="optional"
                disabled={disabled}
                onChange={(event) => update(position.key, { description: event.target.value })}
              />
            )}
          </Field>
          <div className="reservation-position-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label={`Position ${index + 1} entfernen`}
              disabled={disabled || positions.length === 1}
              onClick={() => onChange(positions.filter((candidate) => candidate.key !== position.key))}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
      ))}
      <div className="actions">
        <button type="button" className="btn btn-dashed" disabled={disabled || positions.length >= 100} onClick={add}>
          <Icon name="plus" size={16} /> Position hinzufügen
        </button>
        <button type="button" className="btn" disabled={disabled || positions.length >= 100} onClick={duplicateLast}>
          <Icon name="copy" size={16} /> Letzte Position duplizieren
        </button>
      </div>
      {pricePosition && (
        <PriceKeypadDialog
          value={pricePosition.unitPrice}
          position={positions.indexOf(pricePosition) + 1}
          onApply={(unitPrice) => {
            update(pricePosition.key, { unitPrice });
            setPricePositionKey(null);
          }}
          onClose={() => setPricePositionKey(null)}
        />
      )}
    </section>
  );
}
