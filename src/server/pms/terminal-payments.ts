import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getHabenInvoice } from "../haben-api.ts";
import { db, schema } from "../db.ts";
import { env } from "../env.ts";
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

type Attempt = typeof schema.pmsTerminalPaymentAttempts.$inferSelect;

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

async function createAttempt(userId: string, invoice: Awaited<ReturnType<typeof getHabenInvoice>>) {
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
    const [attempt] = await tx
      .insert(schema.pmsTerminalPaymentAttempts)
      .values({
        userId: env().AUTH_ENABLED ? userId : null,
        invoiceId: invoice.id,
        invoiceNumber: invoice.number!,
        customer: invoice.customer,
        amount: invoice.open,
        status: "sending",
      })
      .returning();
    return attempt!;
  });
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

export async function startInvoiceTerminalPayment(userId: string, invoiceId: string) {
  if (!terminalConfigured()) throw new UserError("Das Kartenterminal ist nicht vollständig konfiguriert.");
  const health = await terminalHealth();
  if (!health.available) throw new UserError(health.message ?? "Das Kartenterminal ist nicht bereit.");
  const invoice = await getHabenInvoice(invoiceId);
  if (invoice.status !== "final" || invoice.kind !== "rechnung" || invoice.currency !== "EUR" || invoice.open <= 0 || !invoice.number) {
    throw new UserError("Diese Rechnung kann nicht am Kartenterminal bezahlt werden.");
  }
  const attempt = await createAttempt(userId, invoice);
  const result = await startTerminalPayment({ id: attempt.id, amount: attempt.amount, reference: attempt.invoiceNumber });
  return attemptOut(await applyResult(attempt, result));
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
  if (FINAL.includes(attempt.status)) return attemptOut(attempt);
  return attemptOut(await applyResult(attempt, await getTerminalPaymentStatus(attempt.id)));
}
