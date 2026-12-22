import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { openRepullSandbox, importRepullSandbox, repullAdmin } from "../../server/functions/repull.ts";
import { errorMessage, formatDate } from "../../lib/format.ts";

type Status = Awaited<ReturnType<typeof repullAdmin>>;

type Room = { id: string; number: string };

function BookingImport({ rooms }: { rooms: Room[] }) {
  const load = useServerFn(openRepullSandbox);
  const save = useServerFn(importRepullSandbox);
  const router = useRouter();
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof openRepullSandbox>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, string>>({});
  const labels = { confirmed: "Bestätigt", pending: "Ausstehend", cancelled: "Storniert", completed: "Abgeschlossen" };
  const selections = batch?.reservations.filter(r => assigned[r.id]).map(r => ({
    id: r.id, version: r.version, roomId: r.status === "cancelled" ? undefined : assigned[r.id],
    euroCents: prices[r.id] ? Math.round(Number(prices[r.id]) * 100) : undefined,
  })) ?? [];

  async function run(importing: boolean) {
    setBusy(true);
    setError("");
    try {
      if (importing && batch) {
        const response = await save({ data: { workspace: batch.workspace, selections } });
        setResults(Object.fromEntries(response.map(r => [r.id, r.result])));
        await router.invalidate();
      } else {
        setBatch(await load());
        setResults({});
        setPrices({});
        setAssigned({});
      }
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  return <fieldset className="stack" disabled={busy}>
    <legend>Booking.com · Reservierungen</legend>
    <p>Die Sandbox liefert bis zu fünf Buchungen nach Anreise absteigend. Der Import belegt echte PMS-Zimmer, legt bei Bedarf Haben-Kontakte an und übernimmt ausgewählte Stornos.</p>
    <button className="btn" type="button" onClick={() => void run(false)}>Buchungen abrufen</button>
    {busy && <p role="status">Bitte warten …</p>}
    {error && <p role="alert" className="banner banner-danger">{error}</p>}
    {batch && <>
      <strong>{batch.reservations.length} Buchungen</strong>
      {batch.reservations.map(r => <div key={r.id} className="stack">
        <strong>{formatDate(r.arrival)} – {formatDate(r.departure)} · {labels[r.status] ?? r.status}</strong>
        <div className="small">{r.listing} · #{r.id} · {r.guests || "–"} Pers. · {r.price ?? "–"} {r.currency}</div>
        {r.status === "cancelled" ? <label>
          <input type="checkbox" checked={!!assigned[r.id]} onChange={e => setAssigned({ ...assigned, [r.id]: e.target.checked ? "cancel" : "" })} />
          Storno übernehmen
        </label> : r.status === "confirmed" && <>
          <label>Zimmer
            <select value={assigned[r.id] ?? ""} onChange={e => setAssigned({ ...assigned, [r.id]: e.target.value })}>
              <option value="">Überspringen</option>
              {rooms.map(room => <option key={room.id} value={room.id}>{room.number}</option>)}
            </select>
          </label>
          {assigned[r.id] && r.currency !== "EUR" && <label>Gesamtpreis in EUR
            <input type="number" step="0.01" min="0" value={prices[r.id] ?? ""} onChange={e => setPrices({ ...prices, [r.id]: e.target.value })} />
          </label>}
        </>}
        {results[r.id] && <p role="status" className={results[r.id] === "Abgeglichen" ? "banner banner-ok" : "banner banner-danger"}>{results[r.id]}</p>}
      </div>)}
      <button className="btn btn-primary" type="button" disabled={!selections.length || batch.reservations.some(r =>
        assigned[r.id] && r.status === "confirmed" && r.currency !== "EUR" && !prices[r.id])}
        onClick={() => void run(true)}>Auswahl ins PMS übernehmen ({selections.length})</button>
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
      if (action === "check" || result.listings) setListings(result.listings);
      setState(result);
      if (state?.pending || state?.errors.length || state?.importError) await router.invalidate();
    } catch (e) {
      if (action === "check") {
        setListings(null);
        setState(previous => previous && { ...previous, connection: null });
      }
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }
  return <details>
    <summary>Integrationen → Channel Manager → Repull</summary>
    <fieldset disabled={busy} className="stack">
      <legend>Booking.com · Produktivbetrieb</legend>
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
        <strong>PMS-Abgleich {state.enabled ? "aktiv" : "inaktiv"} · Hotel {state.hotel || "fehlt"} · API-Schlüssel {state.configured ? "hinterlegt" : "fehlt"} · Webhook {state.verified ? "geprüft" : "Ping ausstehend"}</strong>
        <small>Serverkonfiguration über REPULL_API_KEY, REPULL_HOTEL_ID und REPULL_WEBHOOK_SECRET.</small>
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!state.configured || !state.hotel} onClick={() => void run("check")}>Verbindung prüfen</button>
          {!state.connection && !listings && <button type="button" className="btn" disabled={!state.configured} onClick={() => {
            if (window.confirm("Tarif und Anbieterwechsel geprüft? Booking Connect mit vollen Anbieterrechten öffnen?")) void run("connect");
          }}>Neue Verbindung einrichten</button>}
        </div>
        {state.connection?.needsMapping && <div className="stack" role="status">
          <strong>Booking.com ist verbunden. Die Zimmerzuordnung in Repull fehlt.</strong>
          <p>Ordne die Booking.com-Zimmer in Repull den Listings zu. Prüfe danach hier erneut die Verbindung.</p>
          {state.connection.fixUrl && <a className="btn" href={state.connection.fixUrl} target="_blank" rel="noreferrer">Zimmer in Repull Connect zuordnen</a>}
        </div>}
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
    <details>
      <summary>Sandbox · Testbuchungen</summary>
      <BookingImport rooms={rooms} />
    </details>
  </details>;
}
