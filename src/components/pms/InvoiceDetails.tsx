import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { formatDate, type DateFormat } from "../../lib/format.ts";
import { formatEuro } from "../../lib/money.ts";
import { useAction } from "../../lib/use-action.ts";
import {
  finalizePmsInvoice,
  getPmsInvoiceDetails,
  getPmsTerminalPaymentReadiness,
  getPmsTerminalPaymentState,
  refreshPmsTerminalPayment,
  startPmsTerminalPayment,
} from "../../server/functions/pms.ts";
import { InvoiceCustomerAddressDialog } from "./InvoiceCustomerAddressDialog.tsx";
import { InvoicePaymentDialog } from "./InvoicePaymentDialog.tsx";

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
type PaymentReadiness = Awaited<ReturnType<typeof getPmsTerminalPaymentReadiness>>;
type Attempt = NonNullable<PaymentState["attempt"]>;
const activeStatuses: Attempt["status"][] = ["sending", "awaiting_card", "processing"];
const settledStatuses: Attempt["status"][] = ["successful", "demo_successful"];
const statusLabel: Record<Attempt["status"], string> = {
  sending: "Zahlung wird gestartet …",
  awaiting_card: "Bitte Karte am Terminal vorhalten.",
  processing: "Kartenzahlung wird verarbeitet …",
  successful: "Kartenzahlung erfolgreich.",
  demo_successful: "Simulatorzahlung erfolgreich.",
  cancelled: "Kartenzahlung abgebrochen.",
  failed: "Kartenzahlung fehlgeschlagen.",
  unknown: "Zahlungsstatus ungeklärt – keine zweite Zahlung starten.",
};

/** Rechnungsdaten kommen aus der unveränderten Haben-API; Terminalstatus führt ausschließlich das PMS. */
export function InvoiceDetails({ invoice, dateFormat }: { invoice: Invoice; dateFormat: DateFormat }) {
  const router = useRouter();
  const [currentInvoice, setCurrentInvoice] = useState(invoice);
  const draft = currentInvoice.status === "draft";
  const amountDue = currentInvoice.gross;
  const payable = draft && currentInvoice.kind === "rechnung" && currentInvoice.currency === "EUR" && amountDue > 0;
  const loadState = useServerFn(getPmsTerminalPaymentState);
  const loadReadiness = useServerFn(getPmsTerminalPaymentReadiness);
  const reloadInvoice = useServerFn(getPmsInvoiceDetails);
  const startPayment = useServerFn(startPmsTerminalPayment);
  const refreshPayment = useServerFn(refreshPmsTerminalPayment);
  const finalizeInvoice = useServerFn(finalizePmsInvoice);
  const action = useAction();
  const [payment, setPayment] = useState<PaymentState | null>(null);
  const [readiness, setReadiness] = useState<PaymentReadiness | null>(null);
  const [choosingPayment, setChoosingPayment] = useState(false);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [confirmingFinalize, setConfirmingFinalize] = useState(false);
  const [editingAddress, setEditingAddress] = useState(false);

  useEffect(() => setCurrentInvoice(invoice), [invoice]);

  useEffect(() => {
    if (!payable) return;
    void action.run(async () => {
      const [nextPayment, nextReadiness] = await Promise.all([
        loadState({ data: { invoiceId: currentInvoice.id } }),
        loadReadiness({ data: { invoiceId: currentInvoice.id } }),
      ]);
      setPayment(nextPayment);
      setReadiness(nextReadiness);
    });
  }, [currentInvoice.id, payable]);

  async function addressSaved() {
    await action.run(async () => {
      setReadiness(await loadReadiness({ data: { invoiceId: currentInvoice.id } }));
    }, "Die Kundenanschrift wurde gespeichert. Die Zahlung ist jetzt freigegeben.");
  }

  async function refresh() {
    await action.run(async () => {
      const attempt = await refreshPayment({ data: { invoiceId: currentInvoice.id } });
      setPayment((current) => current && ({ ...current, attempt }));
      if (attempt && settledStatuses.includes(attempt.status)) {
        setCurrentInvoice(await reloadInvoice({ data: { id: currentInvoice.id } }));
        await router.invalidate();
      }
    });
  }

  useEffect(() => {
    if (!payment?.attempt || (!activeStatuses.includes(payment.attempt.status) && !(draft && payment.attempt.status === "demo_successful"))) return;
    const timer = window.setTimeout(() => void refresh(), 3_000);
    return () => window.clearTimeout(timer);
  }, [payment?.attempt?.id, payment?.attempt?.status]);

  async function start() {
    await action.run(async () => {
      const attempt = await startPayment({ data: { invoiceId: currentInvoice.id } });
      setPayment((current) => current && ({ ...current, attempt }));
      if (attempt && settledStatuses.includes(attempt.status)) {
        setCurrentInvoice(await reloadInvoice({ data: { id: currentInvoice.id } }));
        await router.invalidate();
      }
    });
  }

  async function cashPaid(paid: Invoice) {
    setCurrentInvoice(paid);
    action.setNotice({ tone: "ok", text: "Die Barzahlung wurde gespeichert und die Rechnung festgeschrieben." });
    await router.invalidate();
  }

  async function finalizeDraft() {
    await action.run(async () => {
      const finalized = await finalizeInvoice({ data: { invoiceId: currentInvoice.id } });
      setCurrentInvoice(finalized);
      await router.invalidate();
    }, "Die Rechnung wurde festgeschrieben. Das PDF kann jetzt angezeigt werden.");
  }

  const attempt = payment?.attempt ?? null;
  const unresolved = attempt?.status === "unknown";
  const retryable = attempt && ["cancelled", "failed"].includes(attempt.status);
  const finalizationBlocked = Boolean(attempt && (activeStatuses.includes(attempt.status) || unresolved || settledStatuses.includes(attempt.status)));
  const terminalReady = payment?.configured && payment.health.available && !payment.blockedByOtherInvoice && readiness?.ready;
  const paymentReady = Boolean(readiness?.ready);
  const terminalHint = !payment?.configured
    ? "Kartenterminal nicht konfiguriert"
    : payment.blockedByOtherInvoice
      ? "Am Terminal läuft bereits eine andere Zahlung"
      : !payment.health.available
        ? (payment.health.message ?? `Kartenterminal nicht bereit (${payment.health.status})`)
        : null;
  return (
    <div className="invoice-view">
      <header className="invoice-view-head">
        <div>
          <div className="eyebrow">{draft ? "Rechnungsentwurf" : "Rechnung"}</div>
          <h3>{currentInvoice.number ?? "Noch nicht festgeschrieben"}</h3>
          <p>{currentInvoice.customer}</p>
        </div>
        <span className={`invoice-status invoice-status-${currentInvoice.listStatus}`}>
          {invoiceStatusLabel(currentInvoice.listStatus)}
        </span>
      </header>

      {currentInvoice.intro && <p className="invoice-copy">{currentInvoice.intro}</p>}

      <dl className="invoice-meta">
        <div><dt>Rechnungsdatum</dt><dd>{formatDate(currentInvoice.issueDate, dateFormat)}</dd></div>
        <div><dt>Fällig am</dt><dd>{formatDate(currentInvoice.dueDate, dateFormat)}</dd></div>
        {currentInvoice.serviceFrom && currentInvoice.serviceTo && <div><dt>Leistungszeitraum</dt><dd>{formatDate(currentInvoice.serviceFrom, dateFormat)} – {formatDate(currentInvoice.serviceTo, dateFormat)}</dd></div>}
      </dl>

      <div className="invoice-lines-wrap">
        <table className="invoice-lines">
          <thead>
            <tr><th>Pos.</th><th>Leistung</th><th className="num">Menge</th><th className="num">Einzelpreis</th><th className="num">Netto</th></tr>
          </thead>
          <tbody>
            {currentInvoice.lines.map((line) => (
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
        <div><dt>Netto</dt><dd>{formatEuro(currentInvoice.net)}</dd></div>
        <div><dt>Umsatzsteuer</dt><dd>{formatEuro(currentInvoice.tax)}</dd></div>
        <div className="invoice-total"><dt>Gesamt</dt><dd>{formatEuro(currentInvoice.gross)}</dd></div>
        {!draft && <div><dt>Bezahlt</dt><dd>{formatEuro(currentInvoice.paid)}</dd></div>}
        {!draft && <div><dt>Offen</dt><dd>{formatEuro(currentInvoice.open)}</dd></div>}
      </dl>

      {currentInvoice.note && <p className="invoice-copy invoice-note">{currentInvoice.note}</p>}
      <div className="banner">
        {draft
          ? "Dieser Entwurf kann jetzt ohne Zahlung festgeschrieben oder im PMS per Kartenterminal beziehungsweise bar bezahlt werden. Beim Festschreiben wird keine E-Mail versendet."
          : "Die Rechnung ist festgeschrieben. Das Original-PDF wird sicher über das PMS bereitgestellt."}
      </div>
      {payable && payment && !payment.configured && <div className="banner banner-info">Kartenzahlung ist nicht konfiguriert; Barzahlung ist weiterhin möglich.</div>}
      {payable && payment?.blockedByOtherInvoice && <div className="banner banner-info">Das Kartenterminal ist belegt; Barzahlung ist weiterhin möglich.</div>}
      {payable && payment?.configured && !payment.health.available && !attempt && (
        <div className="banner banner-info">{payment.health.message ?? `Kartenterminal nicht bereit (${payment.health.status}).`} Barzahlung ist weiterhin möglich.</div>
      )}
      {payable && readiness && !readiness.ready && (
        <div className="banner banner-warn banner-aktion" role="alert">
          <div>
            <strong>Kundenanschrift unvollständig.</strong>
            <div className="small">Vor der Zahlung ergänzen: {readiness.missing.join(", ")}.</div>
          </div>
          {readiness.contact && (
            <button type="button" className="btn btn-sm" onClick={() => setEditingAddress(true)}>Kundenanschrift ergänzen</button>
          )}
        </div>
      )}
      {attempt && (
        <div className={`banner ${attempt.status === "successful" ? "banner-ok" : attempt.status === "failed" ? "banner-danger" : "banner-info"}`} role="status">
          <div>
            <strong>{statusLabel[attempt.status]}</strong>
            {attempt.statusMessage && <div className="small">{attempt.statusMessage}</div>}
          </div>
        </div>
      )}
      {attempt && settledStatuses.includes(attempt.status) && (
        <div className="banner banner-info">Die Terminalzahlung ist im PMS dokumentiert und die Rechnung wurde in Haben als per Kartenterminal bezahlt übernommen.</div>
      )}
      <NoticeBanner notice={action.notice} />
      <div className="actions">
        {!draft && (
          <a className="btn btn-primary" href={`/api/v1/invoices/${encodeURIComponent(currentInvoice.id)}/pdf`} target="_blank" rel="noreferrer">
            PDF anzeigen
          </a>
        )}
        {payable && (!attempt || retryable) && (
          <button type="button" className="btn btn-primary" disabled={action.busy || !paymentReady} onClick={() => setChoosingPayment(true)}>
            {action.busy || readiness === null ? "Zahlung wird geprüft …" : `Bezahlen – ${formatEuro(amountDue)}`}
          </button>
        )}
        {draft && currentInvoice.kind === "rechnung" && (
          <button
            type="button"
            className="btn"
            disabled={action.busy || finalizationBlocked}
            onClick={() => setConfirmingFinalize(true)}
          >
            Jetzt festschreiben
          </button>
        )}
        {payable && attempt && (unresolved || activeStatuses.includes(attempt.status)) && (
          <button type="button" className="btn" disabled={action.busy} onClick={() => void refresh()}>
            {action.busy ? "Status wird geprüft …" : "Zahlungsstatus prüfen"}
          </button>
        )}
      </div>
      <InvoicePaymentDialog
        open={choosingPayment}
        invoiceId={currentInvoice.id}
        customer={currentInvoice.customer}
        amount={amountDue}
        terminalReady={Boolean(terminalReady)}
        terminalHint={terminalHint}
        onTerminal={() => {
          setChoosingPayment(false);
          setConfirmingPayment(true);
        }}
        onCashPaid={cashPaid}
        onClose={() => setChoosingPayment(false)}
      />
      <ConfirmDialog
        open={confirmingFinalize}
        title="Rechnungsentwurf jetzt festschreiben?"
        confirmLabel="Jetzt festschreiben"
        facts={[
          { label: "Kunde", value: currentInvoice.customer },
          { label: "Rechnungsbetrag", value: formatEuro(currentInvoice.gross), strong: true },
        ]}
        onClose={() => setConfirmingFinalize(false)}
        onConfirm={() => void finalizeDraft()}
      >
        <p>Die Rechnung wird endgültig festgeschrieben und bleibt zunächst offen. Danach kann sie nicht mehr als Entwurf bearbeitet werden.</p>
        <p>Es wird keine E-Mail versendet. Das PDF steht anschließend zum Anzeigen, Drucken oder manuellen Versenden bereit.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmingPayment}
        title={`${draft ? "Rechnungsentwurf" : `Rechnung ${currentInvoice.number}`} am Terminal bezahlen?`}
        confirmLabel="Zahlung starten"
        facts={[
          { label: "Kunde", value: currentInvoice.customer },
          { label: "Terminalbetrag", value: formatEuro(amountDue), strong: true },
        ]}
        onClose={() => setConfirmingPayment(false)}
        onConfirm={() => void start()}
      >
        <p>Am Kartenterminal wird genau dieser Betrag angefordert. Während des Vorgangs darf keine zweite Zahlung gestartet werden.</p>
        {draft && <p>Nur nach einer erfolgreichen Kartenzahlung markiert das PMS den Entwurf in Haben als bezahlt und schreibt ihn ohne E-Mail-Versand fest.</p>}
      </ConfirmDialog>
      {readiness?.contact && (
        <InvoiceCustomerAddressDialog
          open={editingAddress}
          contact={readiness.contact}
          onSaved={addressSaved}
          onClose={() => setEditingAddress(false)}
        />
      )}
    </div>
  );
}
