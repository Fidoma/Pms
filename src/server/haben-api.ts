import { env } from "./env.ts";
import { UserError } from "./errors.ts";

export interface HabenContact {
  id: string;
  kundennummer: string | null;
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  land: string;
  email: string;
  archived: boolean;
}

export interface HabenArticle {
  id: string;
  number: string;
  description: string;
  detail: string;
  unit: string;
  unitPrice: number;
  taxRate: number;
  priceIncludesTax: boolean;
  arbeitskosten: boolean;
  archived: boolean;
}

export interface HabenInvoiceSummary {
  id: string;
  kind: "rechnung" | "storno" | "korrektur";
  status: "draft" | "final";
  listStatus: "entwurf" | "offen" | "teilbezahlt" | "bezahlt" | "ausgebucht" | "ueberfaellig" | "storniert" | "storno" | "korrektur";
  number: string | null;
  contactId: string | null;
  customer: string;
  issueDate: string;
  dueDate: string;
  net: number;
  gross: number;
  paid: number;
  open: number;
  url: string;
}

export interface HabenInvoice extends HabenInvoiceSummary {
  correctsId: string | null;
  serviceFrom: string | null;
  serviceTo: string | null;
  intro: string;
  note: string;
  priceMode: "netto" | "brutto";
  paymentMethod: "ueberweisung" | "lastschrift" | "bereits_bezahlt";
  paidVia: string | null;
  paidOn: string | null;
  currency: string;
  tax: number;
  lockedAt: string | null;
  lines: Array<{
    position: number;
    description: string;
    detail: string;
    itemNumber: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    taxRate: number;
    net: number;
  }>;
}

export interface HabenInvoiceDraftInput {
  contactId: string;
  reservationId: string;
  serviceFrom: string;
  serviceTo: string;
  lines: Array<{
    description: string;
    detail: string;
    itemNumber: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    taxRate: number;
    arbeitskosten?: boolean;
  }>;
}

type Page<T> = { data: T[]; total: number };

async function requestResponse(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${env().HABEN_API_URL.replace(/\/$/, "")}${path}`, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(5_000),
      headers: {
        Authorization: `Bearer ${env().HABEN_API_TOKEN}`,
        ...(env().HABEN_API_HOST ? { Host: env().HABEN_API_HOST } : {}),
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    console.error("Haben-API ist nicht erreichbar", error);
    throw new UserError("Haben ist derzeit nicht erreichbar. Bitte starte Haben und versuche es erneut.");
  }
  return response;
}

async function ensureSuccessful(response: Response): Promise<void> {
  if (!response.ok) {
    let message = `Haben-API antwortet mit ${response.status}.`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // Antworten eines Proxys sind nicht zwingend JSON.
    }
    throw new UserError(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  await ensureSuccessful(response);
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const listHabenContacts = async () => (await request<Page<HabenContact>>("/kontakte?limit=500")).data;
export const getHabenContact = async (id: string) => request<HabenContact>(`/kontakte/${encodeURIComponent(id)}`);
export const listHabenArticles = async () => (await request<Page<HabenArticle>>("/artikel?limit=500")).data;
const publicInvoiceUrl = (id: string) => `${env().HABEN_WEB_URL.replace(/\/$/, "")}/rechnungen/${encodeURIComponent(id)}`;
const withPublicUrl = <T extends HabenInvoiceSummary>(invoice: T): T => ({ ...invoice, url: publicInvoiceUrl(invoice.id) });

export const listHabenInvoices = async () => (await request<Page<HabenInvoiceSummary>>("/rechnungen?externalSource=pms&limit=500")).data.map(withPublicUrl);
export const getHabenInvoice = async (id: string) => withPublicUrl(await request<HabenInvoice>(`/rechnungen/${encodeURIComponent(id)}`));

export async function getHabenInvoicePdf(id: string): Promise<Response> {
  const response = await requestResponse(`/rechnungen/${encodeURIComponent(id)}/pdf`, { headers: { Accept: "application/pdf" } });
  await ensureSuccessful(response);
  return response;
}

export async function finalizeHabenInvoice(id: string) {
  return withPublicUrl(await request<HabenInvoice>(`/rechnungen/${encodeURIComponent(id)}/festschreiben`, {
    method: "POST",
    body: JSON.stringify({ senden: false }),
  }));
}

export async function markHabenInvoicePaid(id: string, paidOn: string, paidVia: string) {
  return withPublicUrl(await request<HabenInvoice>(`/rechnungen/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({
      paymentMethod: "bereits_bezahlt",
      paidVia,
      paidOn,
    }),
  }));
}

export function createHabenContact(input: { name: string; email?: string; strasse?: string; plz?: string; ort?: string; land?: string; telefon?: string; ustId?: string }) {
  return request<HabenContact>("/kontakte", { method: "POST", body: JSON.stringify(input) });
}

export function updateHabenContactAddress(id: string, input: { name: string; email: string; strasse: string; plz: string; ort: string; land: string }) {
  return request<HabenContact>(`/kontakte/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function createHabenInvoice(input: HabenInvoiceDraftInput) {
  return withPublicUrl(await request<HabenInvoice>("/rechnungen", {
    method: "POST",
    body: JSON.stringify({
      contactId: input.contactId,
      externalSource: "pms",
      externalId: input.reservationId,
      serviceFrom: input.serviceFrom,
      serviceTo: input.serviceTo,
      priceMode: "brutto",
      lines: input.lines,
    }),
  }));
}

export async function updateHabenInvoice(id: string, input: HabenInvoiceDraftInput) {
  return withPublicUrl(await request<HabenInvoice>(`/rechnungen/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({
      contactId: input.contactId,
      serviceFrom: input.serviceFrom,
      serviceTo: input.serviceTo,
      priceMode: "brutto",
      lines: input.lines,
    }),
  }));
}
