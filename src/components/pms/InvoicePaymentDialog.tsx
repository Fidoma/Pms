import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../../lib/format.ts";
import { formatEuro, formatEuroInput, parseEuro } from "../../lib/money.ts";
import { payPmsInvoiceCash } from "../../server/functions/pms.ts";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { FormDialog } from "./FormDialog.tsx";

type PaidInvoice = Awaited<ReturnType<typeof payPmsInvoiceCash>>;

export function InvoicePaymentDialog({
  open,
  invoiceId,
  customer,
  amount,
  terminalReady,
  terminalHint,
  onTerminal,
  onCashPaid,
  onClose,
}: {
  open: boolean;
  invoiceId: string;
  customer: string;
  amount: number;
  terminalReady: boolean;
  terminalHint: string | null;
  onTerminal: () => void;
  onCashPaid: (invoice: PaidInvoice) => Promise<void>;
  onClose: () => void;
}) {
  const payCash = useServerFn(payPmsInvoiceCash);
  const [mode, setMode] = useState<"choice" | "cash">("choice");
  const [cashAmount, setCashAmount] = useState(formatEuroInput(amount));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode("choice");
    setCashAmount(formatEuroInput(amount));
    setError(null);
  }, [amount, open]);

  async function submitCash(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseEuro(cashAmount);
    if (cents !== amount) {
      setError(`Der Barbetrag muss genau ${formatEuro(amount)} entsprechen.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const paid = await payCash({ data: { invoiceId, amount: cents } });
      await onCashPaid(paid);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog open={open} title={mode === "choice" ? "Zahlungsart wählen" : "Barzahlung"} onClose={onClose}>
      {mode === "choice" ? (
        <form className="card payment-method-form" onSubmit={(event) => event.preventDefault()}>
          <p className="muted">{customer} · {formatEuro(amount)}</p>
          <div className="payment-method-grid">
            <button type="button" className="payment-method-card" disabled={!terminalReady} onClick={onTerminal}>
              <Icon name="wallet" size={34} />
              <strong>Kartenzahlung</strong>
              <span>{terminalReady ? "Zahlung am ZVT-Terminal starten" : (terminalHint ?? "Kartenterminal nicht verfügbar")}</span>
            </button>
            <button type="button" className="payment-method-card" onClick={() => setMode("cash")}>
              <Icon name="cash" size={34} />
              <strong>Barzahlung</strong>
              <span>Betrag erfassen und als bar bezahlt festschreiben</span>
            </button>
          </div>
          <div className="actions">
            <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
          </div>
        </form>
      ) : (
        <form className="card payment-method-form" onSubmit={submitCash}>
          <p className="muted">{customer}</p>
          <Field label="Bar erhaltener Betrag" hint={`Vollständiger Rechnungsbetrag: ${formatEuro(amount)}`} error={error ?? undefined}>
            {(control) => (
              <input
                {...control}
                name="cashAmount"
                inputMode="decimal"
                value={cashAmount}
                autoFocus
                disabled={busy}
                onChange={(event) => {
                  setCashAmount(event.target.value);
                  setError(null);
                }}
              />
            )}
          </Field>
          <div className="banner banner-info">Die Rechnung wird mit dem Zahlungsweg „bar“ ohne E-Mail-Versand festgeschrieben.</div>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setMode("choice")}>Zurück</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Wird verbucht …" : "Bezahlt"}</button>
          </div>
        </form>
      )}
    </FormDialog>
  );
}
