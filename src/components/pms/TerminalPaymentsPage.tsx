import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon } from "../Icon.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { SideDialog } from "./SideDialog.tsx";
import { formatEuro } from "../../lib/money.ts";
import { errorMessage } from "../../lib/format.ts";
import { getPmsTerminalPaymentDetail, getPmsTerminalPayments, recheckPmsTerminalPaymentStatus } from "../../server/functions/pms.ts";

type History = Awaited<ReturnType<typeof getPmsTerminalPayments>>;
type Payment = History["data"][number];
type PaymentStatus = Payment["status"];
type Detail = Awaited<ReturnType<typeof getPmsTerminalPaymentDetail>>;
export type TerminalPaymentFilters = { q?: string; status?: PaymentStatus; from?: string; to?: string; page: number };

const pageSize = 25;
const statusLabels: Record<PaymentStatus, string> = {
  sending: "Wird gestartet",
  awaiting_card: "Wartet auf Karte",
  processing: "Wird verarbeitet",
  successful: "Erfolgreich",
  demo_successful: "Simulator · nicht produktiv",
  cancelled: "Abgebrochen",
  failed: "Fehlgeschlagen",
  unknown: "Ungeklärt",
};
const statusClass: Record<PaymentStatus, string> = {
  sending: "progress",
  awaiting_card: "progress",
  processing: "progress",
  successful: "success",
  demo_successful: "demo",
  cancelled: "cancelled",
  failed: "failed",
  unknown: "unresolved",
};
const recheckable: PaymentStatus[] = ["sending", "awaiting_card", "processing", "unknown"];
const formatDateTime = (value: string) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(value));

const initialFilters: TerminalPaymentFilters = { page: 1 };

export function TerminalPaymentsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const loadHistory = useServerFn(getPmsTerminalPayments);
  const [history, setHistory] = useState<History | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<TerminalPaymentFilters>(initialFilters);

  const load = useCallback(async (next: TerminalPaymentFilters) => {
    setLoading(true);
    setLoadError(null);
    try {
      setHistory(await loadHistory({ data: next }));
    } catch (cause) {
      setHistory(null);
      setLoadError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [loadHistory]);

  useEffect(() => {
    if (open) void load(filters);
  }, [open]);

  function changeFilters(next: TerminalPaymentFilters) {
    setFilters(next);
    void load(next);
  }

  return (
    <FormDialog open={open} title="Terminalzahlungen" onClose={onClose}>
      <div className="terminal-payments-dialog-content">
        <TerminalPaymentsPage
          history={history}
          loadError={loadError}
          loading={loading}
          filters={filters}
          embedded
          onFiltersChange={changeFilters}
          onReload={() => load(filters)}
        />
        <div className="actions form-footer">
          <button type="button" className="btn" onClick={onClose}>Schließen</button>
        </div>
      </div>
    </FormDialog>
  );
}

export function TerminalPaymentsPage({
  history,
  loadError,
  filters,
  loading = false,
  embedded = false,
  onFiltersChange,
  onReload,
}: {
  history: History | null;
  loadError: string | null;
  filters: TerminalPaymentFilters;
  loading?: boolean;
  embedded?: boolean;
  onFiltersChange?: (filters: TerminalPaymentFilters) => void;
  onReload?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const loadDetail = useServerFn(getPmsTerminalPaymentDetail);
  const recheckStatus = useServerFn(recheckPmsTerminalPaymentStatus);
  const [query, setQuery] = useState(filters.q ?? "");
  const [status, setStatus] = useState<PaymentStatus | "">(filters.status ?? "");
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  useEffect(() => {
    setQuery(filters.q ?? "");
    setStatus(filters.status ?? "");
    setFrom(filters.from ?? "");
    setTo(filters.to ?? "");
  }, [filters.q, filters.status, filters.from, filters.to]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = {
      q: query.trim() || undefined,
      status: status || undefined,
      from: from || undefined,
      to: to || undefined,
      page: 1,
    };
    if (onFiltersChange) onFiltersChange(next);
    else void router.navigate({ to: "/terminalzahlungen", search: next });
  }

  function goToPage(page: number) {
    const next = { ...filters, page };
    if (onFiltersChange) onFiltersChange(next);
    else void router.navigate({ to: "/terminalzahlungen", search: next });
  }

  async function openDetails(payment: Payment) {
    setSelectedId(payment.id);
    setDetail(null);
    setDetailError(null);
    setDetailBusy(true);
    try {
      setDetail(await loadDetail({ data: { id: payment.id } }));
    } catch (cause) {
      setDetailError(errorMessage(cause));
    } finally {
      setDetailBusy(false);
    }
  }

  async function refreshStatus() {
    if (!detail) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      setDetail(await recheckStatus({ data: { id: detail.id } }));
      if (onReload) await onReload();
      else await router.invalidate();
    } catch (cause) {
      setDetailError(errorMessage(cause));
    } finally {
      setDetailBusy(false);
    }
  }

  const totalPages = history ? Math.max(1, Math.ceil(history.total / pageSize)) : 1;

  return (
    <section className="terminal-payments-page" aria-label={embedded ? "Terminalzahlungen" : undefined} aria-labelledby={embedded ? undefined : "terminal-payments-title"}>
      {!embedded && (
        <header className="terminal-payments-heading">
          <div>
            <div className="eyebrow">Verwaltung</div>
            <h1 id="terminal-payments-title">Terminalzahlungen</h1>
          </div>
          <Link className="btn" to="/">
            <Icon name="chevron-left" size={16} /> Belegungsplan
          </Link>
        </header>
      )}

      {history && (
        <section className="terminal-payment-kpis" aria-label="Kennzahlen">
          <article className="terminal-payment-kpi">
            <span>Heute erfolgreich bezahlt</span>
            <strong>{formatEuro(history.summary.todaySuccessfulAmount)}</strong>
          </article>
          <article className="terminal-payment-kpi">
            <span>Erfolgreiche Zahlungen</span>
            <strong>{history.summary.successfulCount}</strong>
          </article>
          <article className="terminal-payment-kpi">
            <span>Ungeklärte Zahlungsvorgänge</span>
            <strong>{history.summary.unresolvedCount}</strong>
          </article>
        </section>
      )}

      <form className="terminal-payment-filters" onSubmit={applyFilters}>
        <label>
          <span>Suche</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechnungsnummer, Gast oder Zahlungs-ID" />
        </label>
        <label>
          <span>Zahlungsstatus</span>
          <select value={status} onChange={(event) => setStatus(event.target.value as PaymentStatus | "")}>
            <option value="">Alle Status</option>
            {(Object.keys(statusLabels) as PaymentStatus[]).map((value) => <option value={value} key={value}>{statusLabels[value]}</option>)}
          </select>
        </label>
        <label>
          <span>Von</span>
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label>
          <span>Bis</span>
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <button className="btn btn-primary" type="submit"><Icon name="search" size={16} /> Anwenden</button>
      </form>

      {loadError ? (
        <section className="terminal-payment-api-error" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <h2>PMS-Zahlungshistorie nicht verfügbar</h2>
            <p>{loadError}</p>
            <p className="muted">Die Historie wird aus der lokalen PMS-Zahlungstabelle geladen.</p>
          </div>
          <button type="button" className="btn" onClick={() => onReload ? void onReload() : void router.invalidate()}>Erneut laden</button>
        </section>
      ) : loading && !history ? (
        <div className="terminal-payment-loading" role="status">Zahlungsvorgänge werden aus dem PMS geladen …</div>
      ) : history ? (
        <>
          <div className="terminal-payment-table-wrap">
            <table className="terminal-payment-table">
              <thead>
                <tr>
                  <th>Datum und Uhrzeit</th>
                  <th>Rechnungsnummer</th>
                  <th>Gast / Kunde</th>
                  <th className="num">Zahlungsbetrag</th>
                  <th>Zahlungsstatus</th>
                  <th>Aktionen</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((payment) => (
                  <tr key={payment.id}>
                    <td>{formatDateTime(payment.createdAt)}</td>
                    <td><button className="terminal-payment-open" type="button" onClick={() => void openDetails(payment)}>{payment.invoiceNumber}</button></td>
                    <td>{payment.customer}</td>
                    <td className="num">{formatEuro(payment.amount)}</td>
                    <td><span className={`terminal-payment-status terminal-payment-status-${statusClass[payment.status]}`}>{statusLabels[payment.status]}</span></td>
                    <td><button className="btn terminal-payment-detail-button" type="button" onClick={() => void openDetails(payment)}>Details</button></td>
                  </tr>
                ))}
                {history.data.length === 0 && (
                  <tr><td className="terminal-payment-empty" colSpan={6}>Keine Zahlungsvorgänge für diese Filter gefunden.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <footer className="terminal-payment-pagination">
            <span className="muted">{history.total} Zahlungsvorgänge · Seite {filters.page} von {totalPages}</span>
            <div>
              <button className="btn" type="button" disabled={filters.page <= 1} onClick={() => goToPage(filters.page - 1)}>Zurück</button>
              <button className="btn" type="button" disabled={filters.page >= totalPages} onClick={() => goToPage(filters.page + 1)}>Weiter</button>
            </div>
          </footer>
        </>
      ) : null}

      <SideDialog
        open={selectedId !== null}
        title={detail ? `Zahlung ${detail.invoiceNumber}` : "Terminalzahlung"}
        caption={detail?.customer}
        onClose={() => {
          setSelectedId(null);
          setDetail(null);
          setDetailError(null);
        }}
      >
        {detailBusy && <p className="muted">Zahlungsdetails werden geladen …</p>}
        {detailError && <div className="banner banner-danger" role="alert">{detailError}</div>}
        {detail && !detailBusy && (
          <div className="terminal-payment-detail">
            <dl>
              <div><dt>Rechnungsnummer</dt><dd>{detail.invoiceNumber}</dd></div>
              <div><dt>Gast / Kunde</dt><dd>{detail.customer}</dd></div>
              <div><dt>Zahlungsbetrag</dt><dd>{formatEuro(detail.amount)}</dd></div>
              <div><dt>Datum und Uhrzeit</dt><dd>{formatDateTime(detail.createdAt)}</dd></div>
              <div><dt>Eindeutige Zahlungs-ID</dt><dd className="mono">{detail.id}</dd></div>
              <div><dt>Terminalreferenz</dt><dd>{detail.terminalReference ?? "–"}</dd></div>
              <div><dt>Zahlungsstatus</dt><dd><span className={`terminal-payment-status terminal-payment-status-${statusClass[detail.status]}`}>{statusLabels[detail.status]}</span></dd></div>
              <div><dt>Fehlermeldung</dt><dd>{detail.errorMessage ?? "–"}</dd></div>
            </dl>
            <div className="actions">
              <a className="btn btn-primary" href={detail.invoiceUrl} target="_blank" rel="noreferrer">Rechnung anzeigen</a>
              {recheckable.includes(detail.status) && (
                <button className="btn" type="button" disabled={detailBusy} onClick={() => void refreshStatus()}>
                  <Icon name="refresh" size={16} /> Status erneut prüfen
                </button>
              )}
            </div>
          </div>
        )}
      </SideDialog>
    </section>
  );
}
