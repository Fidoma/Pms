import { useEffect, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { channelManagerStatus, syncChannelManager } from "../../server/functions/channel-manager.ts";

const unavailable = { ok: false, detail: "PMS-Server nicht erreichbar." };

export function ChannelManagerSettings() {
  const router = useRouter();
  const [state, setState] = useState<Awaited<ReturnType<typeof channelManagerStatus>>>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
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
      <button className="btn" type="button" disabled={busy || !state} onClick={() => void synchronize()}>
        Jetzt synchronisieren
      </button>
    </section>
  );
}
