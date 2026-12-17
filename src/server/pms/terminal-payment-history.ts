import { and, count, desc, eq, inArray, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db.ts";
import { env } from "../env.ts";
import { UserError } from "../errors.ts";
import { refreshTerminalPaymentAttempt } from "./terminal-payments.ts";

const statuses = ["sending", "awaiting_card", "processing", "successful", "demo_successful", "cancelled", "failed", "unknown"] as const;
const statusSchema = z.enum(statuses);
const unresolvedStatuses = ["sending", "awaiting_card", "processing", "unknown"] as const;

export const terminalPaymentHistoryQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    status: statusSchema.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    page: z.number().int().min(1).default(1),
  })
  .refine(({ from, to }) => !from || !to || from <= to, { path: ["to"], message: "Das Enddatum muss am oder nach dem Startdatum liegen." });

export type TerminalPaymentHistoryQuery = z.input<typeof terminalPaymentHistoryQuerySchema>;
export const terminalPaymentHistoryPageSize = 25;
type Attempt = typeof schema.pmsTerminalPaymentAttempts.$inferSelect;

const invoiceUrl = (invoiceId: string) => `${env().HABEN_WEB_URL.replace(/\/$/, "")}/rechnungen/${encodeURIComponent(invoiceId)}`;

function paymentOut(attempt: Attempt) {
  return {
    id: attempt.id,
    invoiceId: attempt.invoiceId,
    invoiceNumber: attempt.invoiceNumber,
    customer: attempt.customer ?? "–",
    amount: attempt.amount,
    status: attempt.status,
    createdAt: attempt.startedAt.toISOString(),
    updatedAt: attempt.updatedAt.toISOString(),
    completedAt: attempt.completedAt?.toISOString() ?? null,
    terminalReference: attempt.gatewayReference,
    errorMessage: attempt.statusMessage,
    invoiceUrl: invoiceUrl(attempt.invoiceId),
    simulated: attempt.status === "demo_successful",
  };
}

function filtersFor(query: z.output<typeof terminalPaymentHistoryQuerySchema>) {
  const filters = [];
  if (query.q) {
    const needle = query.q.toLocaleLowerCase("de-DE");
    filters.push(sql`(
      position(${needle} in lower(${schema.pmsTerminalPaymentAttempts.invoiceNumber})) > 0
      or position(${needle} in lower(coalesce(${schema.pmsTerminalPaymentAttempts.customer}, ''))) > 0
      or position(${needle} in lower(${schema.pmsTerminalPaymentAttempts.id}::text)) > 0
    )`);
  }
  if (query.status) filters.push(eq(schema.pmsTerminalPaymentAttempts.status, query.status));
  if (query.from) filters.push(sql`${schema.pmsTerminalPaymentAttempts.startedAt} at time zone 'Europe/Berlin' >= ${query.from}::date`);
  if (query.to) filters.push(sql`${schema.pmsTerminalPaymentAttempts.startedAt} at time zone 'Europe/Berlin' < (${query.to}::date + interval '1 day')`);
  return filters.length ? and(...filters) : undefined;
}

export async function listTerminalPaymentHistory(input: TerminalPaymentHistoryQuery) {
  const query = terminalPaymentHistoryQuerySchema.parse(input);
  const where = filtersFor(query);
  const offset = (query.page - 1) * terminalPaymentHistoryPageSize;
  const [rows, totalRows, todaySummary, allSuccessful, unresolved] = await Promise.all([
    db
      .select()
      .from(schema.pmsTerminalPaymentAttempts)
      .where(where)
      .orderBy(desc(schema.pmsTerminalPaymentAttempts.startedAt))
      .limit(terminalPaymentHistoryPageSize)
      .offset(offset),
    db.select({ value: count() }).from(schema.pmsTerminalPaymentAttempts).where(where),
    db
      .select({ amount: sum(schema.pmsTerminalPaymentAttempts.amount).mapWith(Number) })
      .from(schema.pmsTerminalPaymentAttempts)
      .where(
        and(
          eq(schema.pmsTerminalPaymentAttempts.status, "successful"),
          sql`${schema.pmsTerminalPaymentAttempts.startedAt} at time zone 'Europe/Berlin' >= (now() at time zone 'Europe/Berlin')::date`,
        ),
      ),
    db.select({ value: count() }).from(schema.pmsTerminalPaymentAttempts).where(eq(schema.pmsTerminalPaymentAttempts.status, "successful")),
    db.select({ value: count() }).from(schema.pmsTerminalPaymentAttempts).where(inArray(schema.pmsTerminalPaymentAttempts.status, unresolvedStatuses)),
  ]);
  return {
    data: rows.map(paymentOut),
    total: totalRows[0]?.value ?? 0,
    limit: terminalPaymentHistoryPageSize,
    offset,
    summary: {
      todaySuccessfulAmount: todaySummary[0]?.amount ?? 0,
      successfulCount: allSuccessful[0]?.value ?? 0,
      unresolvedCount: unresolved[0]?.value ?? 0,
    },
  };
}

export async function terminalPaymentDetail(id: string) {
  const [attempt] = await db.select().from(schema.pmsTerminalPaymentAttempts).where(eq(schema.pmsTerminalPaymentAttempts.id, id)).limit(1);
  if (!attempt) throw new UserError("Dieser Terminal-Zahlungsversuch ist nicht vorhanden.");
  return paymentOut(attempt);
}

export async function recheckTerminalPaymentStatus(id: string) {
  await refreshTerminalPaymentAttempt(id);
  return terminalPaymentDetail(id);
}
