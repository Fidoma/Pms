import { createHabenInvoice, finalizeHabenInvoice, getHabenInvoice, listHabenInvoices, updateHabenInvoice } from "../haben-api.ts";

const germanDayAndMonth = (value: string) => `${value.slice(8, 10)}.${value.slice(5, 7)}`;

/** Kompakter Leistungszeitraum: Das Jahr steht nur am Abreisedatum. */
export const pmsInvoicePeriod = (arrivalDate: string, departureDate: string) =>
  `${germanDayAndMonth(arrivalDate)} – ${germanDayAndMonth(departureDate)}.${departureDate.slice(0, 4)}`;

export const listPmsInvoices = listHabenInvoices;
export const getPmsInvoice = getHabenInvoice;
export const finalizePmsInvoice = finalizeHabenInvoice;

export async function createPmsInvoiceDraft(input: Parameters<typeof createHabenInvoice>[0]) {
  return createHabenInvoice(input);
}

export async function updatePmsInvoiceDraft(id: string, input: Parameters<typeof updateHabenInvoice>[1]) {
  return updateHabenInvoice(id, input);
}

export async function pmsInvoiceAccounting(rootIds: string[]) {
  const invoices = await Promise.all(rootIds.map((id) => getHabenInvoice(id)));
  const active = invoices.filter((invoice) => invoice.status === "final" && invoice.listStatus !== "storniert");
  return {
    documents: active.map((invoice) => ({ id: invoice.id, rootId: invoice.correctsId, status: invoice.status, net: invoice.net })),
    lines: active.flatMap((invoice) => invoice.lines.map((line) => ({ invoiceId: invoice.id, position: line.position, net: line.net }))),
  };
}
