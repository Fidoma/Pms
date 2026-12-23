import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { finalizeHabenInvoice, getHabenContact, getHabenInvoice, markHabenInvoicePaid } from "../haben-api.ts";
import { db, schema } from "../db.ts";
import { UserError } from "../errors.ts";
import {
  getTerminalPaymentStatus,
  startTerminalPayment,
  terminalConfigured,
  terminalHealth,
  type TerminalPaymentStatus,
  type TerminalResult,
} from "../zvt-api.ts";

const BLOCKING: TerminalPaymentStatus[] = ["sending", "awaiting_card", "processing", "unknown"];
const FINAL: TerminalPaymentStatus[] = ["successful", "demo_successful", "cancelled", "failed"];
const SETTLED: TerminalPaymentStatus[] = ["successful", "demo_successful"];

type Attempt = typeof schema.pmsTerminalPaymentAttempts.$inferSelect;

const berlinDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());

const paymentAmount = (invoice: Awaited<ReturnType<typeof getHabenInvoice>>) => invoice.gross;

function paidViaText(attempt: Attempt) {
  const terminal = attempt.status === "demo_successful" ? "Kartenterminal (ZVT-Simulator)" : "Kartenterminal (ZVT)";
  const receipt = typeof attempt.gatewayPayload?.quittungsnummer === "string" ? attempt.gatewayPayload.quittungsnummer.trim() : "";
  const reference = attempt.gatewayReference?.trim() ?? "";
  const detail = receipt ? `Bon-ID ${receipt}` : reference ? `Transaktions-ID ${reference}` : "";
  const available = 120 - terminal.length - 3;
  return detail ? `${terminal} · ${detail.slice(0, Math.max(0, available))}` : terminal;
}

const addressFields = [
  ["strasse", "Straße"],
  ["plz", "PLZ"],
  ["ort", "Ort"],
  ["land", "Land"],
] as const;

export async function terminalPaymentReadiness(invoiceId: string) {
  const invoice = await getHabenInvoice(invoiceId);
  if (!invoice.contactId) {
    return { ready: false as const, missing: ["Kunde"], contact: null };
  }
  const contact = await getHabenContact(invoice.contactId);
  const missing = addressFields.filter(([field]) => !contact[field]?.trim()).map(([, label]) => label);
  return {
    ready: missing.length === 0,
    missing,
    contact: {
      id: contact.id,
      name: contact.name,
      email: contact.email,
      strasse: contact.strasse,
      plz: contact.plz,
      ort: contact.ort,
      land: contact.land,
    },
  };
}

async function assertTerminalPaymentReady(invoiceId: string) {
  const readiness = await terminalPaymentReadiness(invoiceId);
  if (!readiness.ready) {
    throw new UserError(`Die Kundenanschrift ist unvollständig. Bitte im PMS ergänzen: ${readiness.missing.join(", ")}.`);
  }
}

function attemptOut(attempt: Attempt | null) {
  return attempt
    ? {
        id: attempt.id,
        invoiceId: attempt.invoiceId,
        invoiceNumber: attempt.invoiceNumber,
        amount: attempt.amount,
        status: attempt.status,
        gatewayReference: attempt.gatewayReference,
        statusMessage: attempt.statusMessage,
        startedAt: attempt.startedAt.toISOString(),
        completedAt: attempt.completedAt?.toISOString() ?? null,
      }
    : null;
}

async function blockingAttempt() {
  const [attempt] = await db
    .select()
    .from(schema.pmsTerminalPaymentAttempts)
    .where(inArray(schema.pmsTerminalPaymentAttempts.status, BLOCKING))
    .orderBy(desc(schema.pmsTerminalPaymentAttempts.startedAt))
    .limit(1);
  return attempt ?? null;
}

async function latestInvoiceAttempt(invoiceId: string) {
  const [attempt] = await db
    .select()
    .from(schema.pmsTerminalPaymentAttempts)
    .where(eq(schema.pmsTerminalPaymentAttempts.invoiceId, invoiceId))
    .orderBy(desc(schema.pmsTerminalPaymentAttempts.startedAt))
    .limit(1);
  return attempt ?? null;
}

export async function terminalPaymentState(invoiceId: string): Promise<{
  configured: boolean;
  health: Awaited<ReturnType<typeof terminalHealth>>;
  attempt: ReturnType<typeof attemptOut>;
  blockedByOtherInvoice: boolean;
}> {
  if (!terminalConfigured()) {
    return {
      configured: false,
      health: { available: false, status: "NichtKonfiguriert", message: "Das Kartenterminal ist nicht konfiguriert.", simulated: false },
      attempt: null,
      blockedByOtherInvoice: false,
    };
  }
  const [health, blocking, latest] = await Promise.all([terminalHealth(), blockingAttempt(), latestInvoiceAttempt(invoiceId)]);
  return {
    configured: true,
    health,
    attempt: attemptOut(blocking?.invoiceId === invoiceId ? blocking : latest),
    blockedByOtherInvoice: Boolean(blocking && blocking.invoiceId !== invoiceId),
  };
}

async function createAttempt(invoice: Awaited<ReturnType<typeof getHabenInvoice>>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pms:zvt-terminal'))`);
    const [active] = await tx
      .select({ id: schema.pmsTerminalPaymentAttempts.id })
      .from(schema.pmsTerminalPaymentAttempts)
      .where(inArray(schema.pmsTerminalPaymentAttempts.status, BLOCKING))
      .limit(1);
    if (active) throw new UserError("Am Kartenterminal läuft bereits eine Zahlung. Bitte zuerst deren Status klären.");
    const [successful] = await tx
      .select({ id: schema.pmsTerminalPaymentAttempts.id })
      .from(schema.pmsTerminalPaymentAttempts)
      .where(and(eq(schema.pmsTerminalPaymentAttempts.invoiceId, invoice.id), eq(schema.pmsTerminalPaymentAttempts.status, "successful")))
      .limit(1);
    if (successful) throw new UserError("Diese Rechnung wurde am Kartenterminal bereits erfolgreich bezahlt.");
    const [reservation] = await tx
      .select({ bookingNumber: schema.pmsReservations.bookingNumber })
      .from(schema.pmsReservations)
      .where(eq(schema.pmsReservations.invoiceId, invoice.id))
      .limit(1);
    const reference = invoice.number ?? reservation?.bookingNumber ?? `Entwurf-${invoice.id.slice(0, 8)}`;
    const [attempt] = await tx
      .insert(schema.pmsTerminalPaymentAttempts)
      .values({
        invoiceId: invoice.id,
        invoiceNumber: reference,
        customer: invoice.customer,
        amount: paymentAmount(invoice),
        status: "sending",
      })
      .returning();
    return attempt!;
  });
}

async function settleSuccessfulDraft(attempt: Attempt): Promise<Attempt> {
  try {
    const invoice = await getHabenInvoice(attempt.invoiceId);
    if (invoice.status === "draft") {
      await markHabenInvoicePaid(invoice.id, berlinDay(), paidViaText(attempt));
      const finalized = await finalizeHabenInvoice(invoice.id);
      const [updated] = await db
        .update(schema.pmsTerminalPaymentAttempts)
        .set({ invoiceNumber: finalized.number ?? attempt.invoiceNumber, updatedAt: new Date() })
        .where(eq(schema.pmsTerminalPaymentAttempts.id, attempt.id))
        .returning();
      return updated!;
    }
    const [updated] = await db
      .update(schema.pmsTerminalPaymentAttempts)
      .set({ invoiceNumber: invoice.number ?? attempt.invoiceNumber, updatedAt: new Date() })
      .where(eq(schema.pmsTerminalPaymentAttempts.id, attempt.id))
      .returning();
    return updated!;
  } catch (error) {
    console.error("Terminalzahlung erfolgreich, Haben-Abschluss fehlgeschlagen", error);
    const [updated] = await db
      .update(schema.pmsTerminalPaymentAttempts)
      .set({
        status: "unknown",
        statusMessage: "Kartenzahlung erfolgreich, aber die Rechnung konnte in Haben nicht festgeschrieben werden. Keine weitere Zahlung starten; Zahlungsstatus erneut prüfen.",
        completedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.pmsTerminalPaymentAttempts.id, attempt.id))
      .returning();
    return updated!;
  }
}

async function applyAndSettle(attempt: Attempt, result: TerminalResult) {
  const updated = await applyResult(attempt, result);
  return SETTLED.includes(updated.status) ? settleSuccessfulDraft(updated) : updated;
}

async function ensureUniqueReference(attempt: Attempt, reference: string | null) {
  if (!reference) return null;
  const [duplicate] = await db
    .select({ id: schema.pmsTerminalPaymentAttempts.id })
    .from(schema.pmsTerminalPaymentAttempts)
    .where(eq(schema.pmsTerminalPaymentAttempts.gatewayReference, reference))
    .limit(1);
  return duplicate && duplicate.id !== attempt.id ? null : reference;
}

async function applyResult(attempt: Attempt, result: TerminalResult): Promise<Attempt> {
  let status = result.status;
  let message = result.message;
  const reference = await ensureUniqueReference(attempt, result.reference);
  if (result.reference && !reference) {
    status = "unknown";
    message = "Die Terminalreferenz gehört bereits zu einem anderen Zahlungsversuch.";
  }
  const [updated] = await db
    .update(schema.pmsTerminalPaymentAttempts)
    .set({
      status,
      gatewayReference: reference ?? attempt.gatewayReference,
      statusMessage: message,
      gatewayPayload: result.payload,
      completedAt: FINAL.includes(status) ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(schema.pmsTerminalPaymentAttempts.id, attempt.id))
    .returning();
  return updated!;
}

export async function startInvoiceTerminalPayment(invoiceId: string) {
  if (!terminalConfigured()) throw new UserError("Das Kartenterminal ist nicht vollständig konfiguriert.");
  const health = await terminalHealth();
  if (!health.available) throw new UserError(health.message ?? "Das Kartenterminal ist nicht bereit.");
  const invoice = await getHabenInvoice(invoiceId);
  if (invoice.status !== "draft" || invoice.kind !== "rechnung" || invoice.currency !== "EUR" || paymentAmount(invoice) <= 0) {
    throw new UserError("Im PMS können ausschließlich Rechnungsentwürfe am Kartenterminal bezahlt werden.");
  }
  await assertTerminalPaymentReady(invoice.id);
  const attempt = await createAttempt(invoice);
  const result = await startTerminalPayment({ id: attempt.id, amount: attempt.amount, reference: attempt.invoiceNumber });
  return attemptOut(await applyAndSettle(attempt, result));
}

export async function payInvoiceCash(invoiceId: string, amount: number) {
  const invoice = await getHabenInvoice(invoiceId);
  if (invoice.status === "final" && invoice.paymentMethod === "bereits_bezahlt" && invoice.paidVia?.toLocaleLowerCase("de-DE") === "bar") {
    return invoice;
  }
  if (invoice.status !== "draft" || invoice.kind !== "rechnung" || invoice.currency !== "EUR" || invoice.gross <= 0) {
    throw new UserError("Im PMS können ausschließlich Rechnungsentwürfe bar bezahlt werden.");
  }
  if (amount !== invoice.gross) {
    throw new UserError("Der eingegebene Barbetrag muss dem vollständigen Rechnungsbetrag entsprechen.");
  }
  await assertTerminalPaymentReady(invoice.id);
  await markHabenInvoicePaid(invoice.id, berlinDay(), "bar");
  return finalizeHabenInvoice(invoice.id);
}

/** Schreibt einen Entwurf ohne Zahlung und ohne automatischen E-Mail-Versand fest. */
export async function finalizeInvoiceDraft(invoiceId: string) {
  const invoice = await getHabenInvoice(invoiceId);
  if (invoice.status === "final") return invoice;
  if (invoice.status !== "draft" || invoice.kind !== "rechnung") {
    throw new UserError("Im PMS können ausschließlich Rechnungsentwürfe festgeschrieben werden.");
  }
  const attempt = await latestInvoiceAttempt(invoiceId);
  if (attempt && !["cancelled", "failed"].includes(attempt.status)) {
    throw new UserError("Für diese Rechnung besteht bereits ein Terminalzahlungsvorgang. Bitte zuerst den Zahlungsstatus prüfen.");
  }
  return finalizeHabenInvoice(invoice.id);
}

export async function refreshInvoiceTerminalPayment(invoiceId: string) {
  const [attempt] = await db
    .select()
    .from(schema.pmsTerminalPaymentAttempts)
    .where(eq(schema.pmsTerminalPaymentAttempts.invoiceId, invoiceId))
    .orderBy(desc(schema.pmsTerminalPaymentAttempts.startedAt))
    .limit(1);
  if (!attempt) throw new UserError("Für diese Rechnung gibt es keinen Zahlungsversuch.");
  return refreshTerminalPaymentAttempt(attempt.id);
}

export async function refreshTerminalPaymentAttempt(id: string) {
  const [attempt] = await db.select().from(schema.pmsTerminalPaymentAttempts).where(eq(schema.pmsTerminalPaymentAttempts.id, id)).limit(1);
  if (!attempt) throw new UserError("Dieser Terminal-Zahlungsversuch ist nicht vorhanden.");
  if (SETTLED.includes(attempt.status)) return attemptOut(await settleSuccessfulDraft(attempt));
  if (FINAL.includes(attempt.status)) return attemptOut(attempt);
  return attemptOut(await applyAndSettle(attempt, await getTerminalPaymentStatus(attempt.id)));
}
