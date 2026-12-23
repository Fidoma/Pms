import { useEffect, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import {
  channelManagerStatus,
  syncChannelManager,
  channelRoomSelection,
} from "../../server/functions/channel-manager.ts";

const unavailable = { ok: false, detail: "PMS-Server nicht erreichbar." };

export type RoomSelection = Awaited<ReturnType<typeof channelRoomSelection>>;
type Room = { id: string; number: string; name: string };

export function ChannelManagerSettings({
  rooms,
  selection,
  onChange,
  disabled,
}: {
  rooms: Room[];
  selection?: RoomSelection;
  onChange: (selection?: RoomSelection) => void;
  disabled: boolean;
}) {
  const [saved, setSaved] = useState<RoomSelection | null>();
  const [query, setQuery] = useState("");
  const listing = selection ?? saved;
  const selected = rooms.filter((room) => listing?.roomIds.includes(room.id));
  const options = rooms.filter((room) =>
    (room.number + " " + room.name).toLowerCase().includes(query.trim().toLowerCase()),
  );
  function toggle(id: string) {
    if (!listing) return;
    const ids = new Set(selected.map((room) => room.id));
    if (ids.has(id)) ids.delete(id);
    else if (ids.size < listing.units) ids.add(id);
    const unchanged = saved && saved.roomIds.length === ids.size && saved.roomIds.every((key) => ids.has(key));
    onChange(unchanged ? undefined : { ...listing, roomIds: [...ids] });
  }
  const router = useRouter();
  const [state, setState] = useState<Awaited<ReturnType<typeof channelManagerStatus>>>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void channelRoomSelection()
      .then((value) => {
        if (current) setSaved(value);
      })
      .catch(() => {
        if (current) setSaved(null);
      });
    void channelManagerStatus()
      .catch(() => unavailable)
      .then((result) => {
        if (current) setState(result);
      });
    return () => {
      current = false;
    };
  }, []);

  async function synchronize() {
    setBusy(true);
    try {
      setState(await syncChannelManager().catch(() => unavailable));
      await router.invalidate();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="channel-manager-settings" aria-label="Booking.com über Channel Manager">
      <div>
        <strong>Booking.com · Channel Manager</strong>
        <div
          role="status"
          className={`status ${busy || !state ? "status-pulse" : state.ok ? "status-ok" : "status-danger"}`}
        >
          <span className="status-label">
            {busy ? "Synchronisierung läuft …" : !state ? "Prüfung läuft …" : state.ok ? "Aktiv" : "Fehlgeschlagen"}
          </span>
          {!busy && state?.detail && <small>{state.detail}</small>}
        </div>
      </div>
      <button
        className="btn"
        type="button"
        disabled={busy || !state || disabled || !!selection}
        onClick={() => void synchronize()}
      >
        Jetzt synchronisieren
      </button>
      {saved === null && <small>Die Zimmerzuordnung konnte nicht geladen werden.</small>}
      {listing && (
        <fieldset className="channel-rooms" disabled={busy || disabled}>
          <legend>Zimmer für Booking.com</legend>
          <p className="muted">
            {listing.name} · Listing {listing.listing}
          </p>
          <details
            onToggle={(event) => {
              if (!event.currentTarget.open) setQuery("");
            }}
          >
            <summary>
              <span>{selected.length ? selected.map((r) => "Zimmer " + r.number).join(", ") : "Zimmer auswählen"}</span>
              <span className="channel-count" aria-live="polite">
                {selected.length} von {listing.units}
              </span>
            </summary>
            {rooms.length > 6 && (
              <input
                type="search"
                aria-label="Zimmer suchen"
                placeholder="Zimmernummer oder Name"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.preventDefault();
                }}
              />
            )}
            <div className="channel-room-options">
              {options.map((room) => {
                const checked = selected.some((r) => r.id === room.id);
                return (
                  <label key={room.id}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selected.length >= listing.units}
                      onChange={() => toggle(room.id)}
                    />
                    <span>
                      Zimmer {room.number}
                      {room.name && " · " + room.name}
                    </span>
                  </label>
                );
              })}
              {!options.length && <span className="muted">Keine passenden Zimmer.</span>}
            </div>
          </details>
          <small className="muted">
            {selected.length < listing.units
              ? `Noch ${listing.units - selected.length} Zimmer auswählen.`
              : selected.length > listing.units
                ? "Bitte die Auswahl auf die Größe des Listings reduzieren."
                : "Zum Wechseln zuerst ein Zimmer abwählen."}{" "}
            Bestehende Reservierungen bleiben unverändert.
          </small>
        </fieldset>
      )}
    </section>
  );
}
