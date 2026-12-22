import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { openRepullSandbox, repullAdmin } from "../../server/functions/repull.ts";
import { errorMessage, formatDate } from "../../lib/format.ts";

type Status = Awaited<ReturnType<typeof repullAdmin>>;

function SandboxPreview() {
  const load = useServerFn(openRepullSandbox);
  const [demo, setDemo] = useState<Awaited<ReturnType<typeof openRepullSandbox>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listing, setListing] = useState("");
  const [channel, setChannel] = useState("booking");
  const [page, setPage] = useState(0);
  const rows = demo?.reservations.filter(r => (!listing || r.listing === listing) && (!channel || r.channel === channel)) ?? [];
  const labels = { confirmed: "Bestätigt", pending: "Ausstehend", cancelled: "Storniert", completed: "Abgeschlossen" };

  async function refresh() {
    setBusy(true);
    setError("");
    setDemo(undefined);
    try {
      const result = await load();
      setDemo(result);
      setListing("");
      setChannel(result.reservations.some(r => r.channel === "booking") ? "booking" : "");
      setPage(0);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  return <fieldset className="stack">
    <legend>Repull-Sandbox · Nur Vorschau</legend>
    <p>Beim ersten Öffnen legt Repull die Demo-Umgebung an. Deine Zimmer, Reservierungen und Haben-Kontakte bleiben unverändert.</p>
    <button className="btn" type="button" disabled={busy} onClick={() => void refresh()}>
      {busy ? "Lade Demodaten …" : demo ? "Demodaten aktualisieren" : "Sandbox öffnen"}
    </button>
    {error && <p role="alert" className="banner banner-danger">{error}</p>}
    {demo && <>
      <strong>{demo.listings.length} Listings · {demo.reservations.length} Demo-Reservierungen</strong>
      <label>Kanal
        <select value={channel} onChange={e => { setChannel(e.target.value); setPage(0); }}>
          <option value="">Alle Kanäle</option>
          {[...new Set(demo.reservations.map(r => r.channel))].map(c =>
            <option key={c} value={c}>{c === "booking" ? "Booking.com" : c}</option>)}
        </select>
      </label>
      <label>Unterkunft
        <select value={listing} onChange={e => { setListing(e.target.value); setPage(0); }}>
          <option value="">Alle Unterkünfte</option>
          {demo.listings.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      {rows.slice(page * 5, page * 5 + 5).map(r => <div key={r.id}>
        <strong>{formatDate(r.arrival)} – {formatDate(r.departure)}</strong> · {labels[r.status] ?? r.status}
        <div className="small">{demo.listings.find(l => l.id === r.listing)?.name ?? r.listing} · {r.channel} · {r.guests ?? "–"} Pers. · {r.price ?? "–"} {r.currency}</div>
      </div>)}
      <div className="actions">
        <button type="button" className="btn" disabled={!page} onClick={() => setPage(page - 1)}>Zurück</button>
        <span>{rows.length ? page * 5 + 1 : 0}–{Math.min(rows.length, page * 5 + 5)} von {rows.length}</span>
        <button type="button" className="btn" disabled={(page + 1) * 5 >= rows.length} onClick={() => setPage(page + 1)}>Weiter</button>
      </div>
    </>}
  </fieldset>;
}

export function RepullSettings({ rooms }: { rooms: { id: string; number: string }[] }) {
  const [token, setToken] = useState("");
  const request = useServerFn(repullAdmin);
  const router = useRouter();
  const [state, setState] = useState<Status>();
  const [listings, setListings] = useState<Status["listings"]>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: Parameters<typeof repullAdmin>[0]["data"]["action"], eventId?: string) {
    setBusy(true);
    setError("");
    try {
      const result = await request({ data: { action, eventId, mapping, token } });
      if (result.url) { window.location.assign(result.url); return; }
      if (!state || action === "enable") setMapping(result.mapping);
      if (result.listings) setListings(result.listings);
      setState(result);
      if (state?.pending || state?.errors.length || state?.importError) await router.invalidate();
    } catch (e) {
      if (action === "check") setListings(null);
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }
  return <details>
    <summary>Integrationen → Channel Manager → Repull</summary>
    <SandboxPreview />
    <details>
      <summary>Booking.com · Produktivbetrieb</summary>
    <fieldset disabled={busy} className="stack">
      <legend>Produktivverwaltung</legend>
      {!state && <>
        <label>Verwaltungsschlüssel
          <input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} />
        </label>
        <button type="button" className="btn" disabled={!token} onClick={() => void run("read")}>Verwaltung öffnen</button>
      </>}
      <p className="muted">Free umfasst 3 Listings und 1.000 API-Aufrufe pro Monat. Weitere Aufrufe können kostenpflichtig sein.
        Fünf einzelne Listings überschreiten das Limit. <a href="https://repull.dev/pricing" target="_blank" rel="noreferrer">Tarife prüfen</a></p>
      <p>Booking Connect erteilt volle Anbieterrechte und kann einen bestehenden Channel Manager ersetzen. Das PMS liest ausschließlich Reservierungen und Verbindungsdaten.</p>
      {state && <>
        <strong>{state.enabled ? "Aktiv" : "Inaktiv"} · Hotel {state.hotel || "fehlt"} · API-Schlüssel {state.configured ? "hinterlegt" : "fehlt"} · Webhook {state.verified ? "geprüft" : "Ping ausstehend"}</strong>
        <small>Serverkonfiguration über REPULL_API_KEY, REPULL_HOTEL_ID und REPULL_WEBHOOK_SECRET.</small>
        <div className="actions">
          <button type="button" className="btn" disabled={!state.configured} onClick={() => {
            if (window.confirm("Tarif und Anbieterwechsel geprüft? Booking Connect mit vollen Anbieterrechten öffnen?")) void run("connect");
          }}>Booking.com verbinden</button>
          <button type="button" className="btn" disabled={!state.configured} onClick={() => void run("check")}>Verbindung prüfen</button>
        </div>
        {listings && <>
          <strong>Verbunden · {listings.length} Listings</strong>
          {rooms.map(room => <label key={room.id}>Zimmer {room.number}
            <select value={mapping[room.id] ?? ""} onChange={event => {
              const next = { ...mapping };
              if (event.target.value) next[room.id] = event.target.value;
              else delete next[room.id];
              setMapping(next);
            }}>
              <option value="">Nicht zugeordnet</option>
              {listings.map(l => <option key={l.id} value={l.id}>{l.name} · {l.id} ({l.units} Zimmer)</option>)}
            </select>
          </label>)}
          <button type="button" className="btn btn-primary" disabled={!state.verified} onClick={() => void run("enable")}>Zuordnung speichern und aktivieren</button>
        </>}
        <p>Letzter Erfolg {state.last ? new Date(state.last).toLocaleString("de-DE") : "–"} · {state.pending} ausstehend</p>
        <div className="actions">
          <button type="button" className="btn" onClick={() => void run("read")}>Status aktualisieren</button>
          <button type="button" className="btn" disabled={!state.enabled} onClick={() => void run("sync")}>Reservierungen abgleichen</button>
          {state.enabled && <button type="button" className="btn" onClick={() => void run("disable")}>Deaktivieren</button>}
        </div>
        {state.importError && <p role="alert">Import fehlgeschlagen. Abgleich erneut starten.</p>}
        {state.errors.map(item => <div key={item.id} className="banner banner-danger" role="alert">
          Repull #{item.remote} · {item.error} ({item.attempts} Versuche{item.due ? ", Wiederholung geplant" : ""})
          <button type="button" className="btn" disabled={!state.enabled} onClick={() => void run("retry", item.id)}>Nach Klärung erneut prüfen</button>
        </div>)}
      </>}
      {busy && <p role="status">Bitte warten …</p>}
      {error && <p className="banner banner-danger" role="alert">{error}</p>}
    </fieldset>
    </details>
  </details>;
}
