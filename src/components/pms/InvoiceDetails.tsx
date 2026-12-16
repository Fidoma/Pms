import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { formatDate, type DateFormat } from "../../lib/format.ts";
import { formatEuro } from "../../lib/money.ts";
import { useAction } from "../../lib/use-action.ts";
import {
  getPmsInvoiceDetails,
  getPmsTerminalPaymentState,
  refreshPmsTerminalPayment,
  startPmsTerminalPayment,
} from "../../server/functions/pms.ts";

type Invoice = Awaited<ReturnType<typeof getPmsInvoiceDetails>>;

const statusLabels: Record<Invoice["listStatus"], string> = {
  entwurf: "Entwurf",
  offen: "Offen",
  teilbezahlt: "Teilbezahlt",
  bezahlt: "Bezahlt",
  ausgebucht: "Ausgebucht",
  ueberfaellig: "Überfällig",
  storniert: "Storniert",
  storno: "Storno",
  korrektur: "Korrektur",
};

export const invoiceStatusLabel = (status: Invoice["listStatus"]) => statusLabels[status];

const quantity = (value: number) =>
  new Intl.NumberFormat("de-DE", { minimumFractionDigits: value % 1000 === 0 ? 0 : 1, maximumFractionDigits: 3 }).format(value / 1000);

type PaymentState = Awaited<ReturnType<typeof getPmsTerminalPaymentState>>;
type Attempt = NonNullable<PaymentState["attempt"]>;
const activeStatuses: Attempt["status"][] = ["sending", "awaiting_card", "processing"];
const statusLabel: Record<Attempt["status"], string> = {
  sending: "Zahlung wird gestartet …",
  awaiting_card: "Bitte Karte am Terminal vorhalten.",
  processing: "Kartenzahlung wird verarbeitet …",
  successful: "Kartenzahlung erfolgreich.",
  demo_successful: "Simulatorzahlung erfolgreich – nicht gebucht.",
  cancelled: "Kartenzahlung abgebrochen.",
  failed: "Kartenzahlung fehlgeschlagen.",
  unknown: "Zahlungsstatus ungeklärt – keine zweite Zahlung starten.",
};

/** Rechnungsdaten kommen aus der unveränderten Haben-API; Terminalstatus führt ausschließlich das PMS. */
export function InvoiceDetails({ invoice, dateFormat }: { invoice: Invoice; dateFormat: DateFormat }) {
  const draft = invoice.status === "draft";
  const payable = !draft && invoice.kind === "rechnung" && invoice.currency === "EUR" && invoice.open > 0;
  const loadState = useServerFn(getPmsTerminalPaymentState);
  const startPayment = useServerFn(startPmsTerminalPayment);
  const refreshPayment = useServerFn(refreshPmsTerminalPayment);
  const action = useAction();
  const [payment, setPayment] = useState<PaymentState | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!payable) return;
    void action.run(async () => setPayment(await loadState({ data: { invoiceId: invoice.id } })));
  }, [invoice.id, payable]);

  async function refresh() {
    await action.run(async () => {
      const attempt = await refreshPayment({ data: { invoiceId: invoice.id } });
      setPayment((current) => current && ({ ...current, attempt }));
    });
  }

  useEffect(() => {
    if (!payment?.attempt || !activeStatuses.includes(payment.attempt.status)) return;
    const timer = window.setTimeout(() => void refresh(), 3_000);
    return () => window.clearTimeout(timer);
  }, [payment?.attempt?.id, payment?.attempt?.status]);

  async function start() {
    await action.run(async () => {
      const attempt = await startPayment({ data: { invoiceId: invoice.id } });
      setPayment((current) => current && ({ ...current, attempt }));
    });
  }

  const attempt = payment?.attempt ?? null;
  const unresolved = attempt?.status === "unknown";
  const retryable = attempt && ["cancelled", "failed", "demo_successful"].includes(attempt.status);
  const terminalReady = payment?.configured && payment.health.available && !payment.blockedByOtherInvoice;
  return (
    <div className="invoice-view">
      <header className="invoice-view-head">
        <div>
          <div className="eyebrow">{draft ? "Rechnungsentwurf" : "Rechnung"}</div>
          <h3>{invoice.number ?? "Noch nicht festgeschrieben"}</h3>
          <p>{invoice.customer}</p>
        </div>
        <span className={`invoice-status invoice-status-${invoice.listStatus}`}>{invoiceStatusLabel(invoice.listStatus)}</span>
      </header>

      {invoice.intro && <p className="invoice-copy">{invoice.intro}</p>}

      <dl className="invoice-meta">
        <div><dt>Rechnungsdatum</dt><dd>{formatDate(invoice.issueDate, dateFormat)}</dd></div>
        <div><dt>Fällig am</dt><dd>{formatDate(invoice.dueDate, dateFormat)}</dd></div>
        {invoice.serviceFrom && invoice.serviceTo && <div><dt>Leistungszeitraum</dt><dd>{formatDate(invoice.serviceFrom, dateFormat)} – {formatDate(invoice.serviceTo, dateFormat)}</dd></div>}
      </dl>

      <div className="invoice-lines-wrap">
        <table className="invoice-lines">
          <thead>
            <tr><th>Pos.</th><th>Leistung</th><th className="num">Menge</th><th className="num">Einzelpreis</th><th className="num">Netto</th></tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.position}>
                <td>{line.position}</td>
                <td>
                  <strong>{line.description}</strong>
                  {line.detail && <small>{line.detail}</small>}
                  {line.itemNumber && <small>Art.-Nr. {line.itemNumber}</small>}
                </td>
                <td className="num">{quantity(line.quantity)} {line.unit}</td>
                <td className="num">{formatEuro(line.unitPrice)}</td>
                <td className="num">{formatEuro(line.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="invoice-totals">
        <div><dt>Netto</dt><dd>{formatEuro(invoice.net)}</dd></div>
        <div><dt>Umsatzsteuer</dt><dd>{formatEuro(invoice.tax)}</dd></div>
        <div className="invoice-total"><dt>Gesamt</dt><dd>{formatEuro(invoice.gross)}</dd></div>
        {!draft && <div><dt>Bezahlt</dt><dd>{formatEuro(invoice.paid)}</dd></div>}
        {!draft && <div><dt>Offen</dt><dd>{formatEuro(invoice.open)}</dd></div>}
      </dl>

      {invoice.note && <p className="invoice-copy invoice-note">{invoice.note}</p>}
      <div className="banner">
        {draft
          ? "Der Entwurf ist noch änderbar. Rechnungsnummer, PDF, E-Rechnung und Buchung entstehen erst beim Festschreiben in Haben."
          : "Die Rechnung ist festgeschrieben. Buchhaltungsaktionen und das Original-PDF bleiben in Haben."}
      </div>
      {payable && payment && !payment.configured && <div className="banner banner-warn">Das Kartenterminal ist noch nicht konfiguriert.</div>}
      {payable && payment?.blockedByOtherInvoice && <div className="banner banner-warn">Am Kartenterminal läuft bereits die Zahlung einer anderen Rechnung.</div>}
      {payable && payment?.configured && !payment.health.available && !attempt && (
        <div className="banner banner-warn">{payment.health.message ?? `Kartenterminal nicht bereit (${payment.health.status}).`}</div>
      )}
      {attempt && (
        <div className={`banner ${attempt.status === "successful" ? "banner-ok" : attempt.status === "failed" ? "banner-danger" : "banner-info"}`} role="status">
          <div>
            <strong>{statusLabel[attempt.status]}</strong>
            {attempt.statusMessage && <div className="small">{attempt.statusMessage}</div>}
          </div>
        </div>
      )}
      {attempt?.status === "successful" && (
        <div className="banner banner-info">Die Terminalzahlung ist im PMS dokumentiert. Der Zahlungsabgleich der externen Rechnung bleibt in Haben.</div>
      )}
      <NoticeBanner notice={action.notice} />
      <div className="actions">
        <a className="btn btn-primary" href={invoice.url} target="_blank" rel="noreferrer">
          {draft ? "In Haben prüfen und festschreiben" : "In Haben öffnen"}
        </a>
        {payable && (!attempt || retryable) && (
          <button type="button" className="btn btn-primary" disabled={action.busy || !terminalReady} onClick={() => setConfirming(true)}>
            {action.busy || payment === null ? "Terminal wird geprüft …" : `Bezahlen – ${formatEuro(invoice.open)}`}
          </button>
        )}
        {payable && attempt && (unresolved || activeStatuses.includes(attempt.status)) && (
          <button type="button" className="btn" disabled={action.busy} onClick={() => void refresh()}>
            {action.busy ? "Status wird geprüft …" : "Zahlungsstatus prüfen"}
          </button>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        title={`Rechnung ${invoice.number} am Terminal bezahlen?`}
        confirmLabel="Zahlung starten"
        facts={[
          { label: "Kunde", value: invoice.customer },
          { label: "Offener Betrag", value: formatEuro(invoice.open), strong: true },
        ]}
        onClose={() => setConfirming(false)}
        onConfirm={() => void start()}
      >
        <p>Am Kartenterminal wird genau dieser Betrag angefordert. Während des Vorgangs darf keine zweite Zahlung gestartet werden.</p>
      </ConfirmDialog>
    </div>
  );
}
