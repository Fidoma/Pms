import { createServerFn } from "@tanstack/react-start";
import { env } from "../env.ts";
import { z } from "zod";

import { updateHabenContactAddress } from "../haben-api.ts";
import {
  cancelReservation,
  createReservationInvoice,
  createReservation,
  createRoom,
  defaultScheduleRange,
  finalizeInvoiceDraft,
  getTourismReport,
  getPmsInvoice,
  getPmsSettings,
  hotelStatistics,
  prefillTourismReport,
  listReservations,
  listPmsInvoices,
  listRooms,
  markDepartingRoomsDirty,
  payInvoiceCash,
  reservationSchedule,
  reservationFormOptions,
  reservationInputSchema,
  roomStatistics,
  roomStatisticsPeriods,
  roomInputSchema,
  refreshInvoiceTerminalPayment,
  listTerminalPaymentHistory,
  recheckTerminalPaymentStatus,
  setRoomArchived,
  setRoomCleaningStatus,
  savePmsSettings,
  pmsSettingsInputSchema,
  saveTourismReport,
  startInvoiceTerminalPayment,
  terminalPaymentState,
  terminalPaymentReadiness,
  terminalPaymentDetail,
  terminalPaymentHistoryQuerySchema,
  tourismReportCsv,
  tourismReportInputSchema,
  tourismCountries,
  updateReservation,
  updateRoom,
} from "../pms/index.ts";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());

const scheduleInputSchema = z.object({
  start: z.string().optional(),
  end: z.string().optional(),
});

export const getReservationSchedule = createServerFn({ method: "GET" })
  .validator(scheduleInputSchema)
  .handler(async ({ data }) => {
    const currentDay = today();
    const settings = await getPmsSettings();
    const defaults = defaultScheduleRange(currentDay, settings.scrollDays);
    const explicitRange = data.start && data.end ? { startDate: data.start, endDate: data.end } : defaults;
    return reservationSchedule(explicitRange.startDate, explicitRange.endDate, currentDay);
  });

export const getReservations = createServerFn({ method: "GET" })
  .handler(() => listReservations());

export const getPmsInvoices = createServerFn({ method: "GET" })
  .handler(() => listPmsInvoices());

export const getPmsInvoiceDetails = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.uuid() }))
  .handler(({ data }) => getPmsInvoice(data.id));

export const getPmsTerminalPaymentState = createServerFn({ method: "GET" })
  .validator(z.object({ invoiceId: z.uuid() }))
  .handler(({ data }) => terminalPaymentState(data.invoiceId));

export const getPmsTerminalPaymentReadiness = createServerFn({ method: "GET" })
  .validator(z.object({ invoiceId: z.uuid() }))
  .handler(({ data }) => terminalPaymentReadiness(data.invoiceId));

export const updatePmsInvoiceCustomerAddress = createServerFn({ method: "POST" })
  .validator(z.object({
    contactId: z.uuid(),
    name: z.string().trim().min(1, "Der Name fehlt.").max(200),
    email: z.string().trim().email("Die E-Mail-Adresse ist ungültig.").or(z.literal("")),
    strasse: z.string().trim().min(1, "Die Straße fehlt.").max(200),
    plz: z.string().trim().min(1, "Die PLZ fehlt.").max(20),
    ort: z.string().trim().min(1, "Der Ort fehlt.").max(100),
    land: z.string().trim().toUpperCase().length(2, "Das Land muss als zweistelliger Code angegeben werden."),
  }))
  .handler(({ data }) => {
    const { contactId, ...contact } = data;
    return updateHabenContactAddress(contactId, contact);
  });

export const startPmsTerminalPayment = createServerFn({ method: "POST" })
  .validator(z.object({ invoiceId: z.uuid() }))
  .handler(({ data }) => startInvoiceTerminalPayment(data.invoiceId));

export const payPmsInvoiceCash = createServerFn({ method: "POST" })
  .validator(z.object({ invoiceId: z.uuid(), amount: z.number().int().positive() }))
  .handler(({ data }) => payInvoiceCash(data.invoiceId, data.amount));

export const finalizePmsInvoice = createServerFn({ method: "POST" })
  .validator(z.object({ invoiceId: z.uuid() }))
  .handler(({ data }) => finalizeInvoiceDraft(data.invoiceId));

export const refreshPmsTerminalPayment = createServerFn({ method: "POST" })
  .validator(z.object({ invoiceId: z.uuid() }))
  .handler(({ data }) => refreshInvoiceTerminalPayment(data.invoiceId));

export const getPmsTerminalPayments = createServerFn({ method: "GET" })
  .validator(terminalPaymentHistoryQuerySchema)
  .handler(({ data }) => listTerminalPaymentHistory(data));

export const getPmsTerminalPaymentDetail = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.uuid() }))
  .handler(({ data }) => terminalPaymentDetail(data.id));

export const recheckPmsTerminalPaymentStatus = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid() }))
  .handler(({ data }) => recheckTerminalPaymentStatus(data.id));

export const getReservationFormOptions = createServerFn({ method: "GET" })
  .handler(() => reservationFormOptions());

export const savePmsSettingsOptions = createServerFn({ method: "POST" })
  .validator(pmsSettingsInputSchema)
  .handler(({ data }) => savePmsSettings("local", data));

export const saveReservation = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid().nullable(), reservation: reservationInputSchema }))
  .handler(async ({ data }) => {
    const row = data.id ? await updateReservation("local", data.id, data.reservation) : await createReservation("local", data.reservation);
    return { id: row.id };
  });

export const cancelPmsReservation = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data }) => {
    await cancelReservation("local", data.id);
    return { ok: true };
  });

export const createPmsReservationInvoice = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data }) => {
    return createReservationInvoice("local", data.id, today());
  });

export const getRooms = createServerFn({ method: "GET" })
  .handler(async () => {
    await markDepartingRoomsDirty(today());
    return listRooms({ archived: true });
  });

export const getRoomStatistics = createServerFn({ method: "GET" })
  .validator(z.object({ roomId: z.uuid(), period: z.enum(roomStatisticsPeriods) }))
  .handler(({ data }) => roomStatistics(data.roomId, data.period, today()));

export const getHotelStatistics = createServerFn({ method: "GET" })
  .validator(z.object({ period: z.enum(roomStatisticsPeriods) }))
  .handler(({ data }) => hotelStatistics(data.period, today()));

const tourismPeriodSchema = z.object({ year: z.number().int().min(2000).max(2200), month: z.number().int().min(1).max(12) });

export const getPmsTourismReport = createServerFn({ method: "GET" })
  .validator(tourismPeriodSchema)
  .handler(async ({ data }) => ({
    report: (await getTourismReport(data.year, data.month)) ?? (await prefillTourismReport(data.year, data.month)),
    countries: tourismCountries,
  }));

export const savePmsTourismReport = createServerFn({ method: "POST" })
  .validator(tourismReportInputSchema)
  .handler(({ data }) => saveTourismReport("local", data));

export const exportPmsTourismReport = createServerFn({ method: "POST" })
  .validator(z.object({ report: tourismReportInputSchema, includeHeader: z.boolean() }))
  .handler(({ data }) => ({
    filename: `HOTE_haben_${data.report.year}-${String(data.report.month).padStart(2, "0")}.csv`,
    content: Buffer.from(tourismReportCsv(data.report, data.includeHeader)).toString("base64"),
  }));

export const saveRoom = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid().nullable(), room: roomInputSchema }))
  .handler(async ({ data }) => {
    const row = data.id ? await updateRoom("local", data.id, data.room) : await createRoom("local", data.room);
    return { id: row.id };
  });

export const archiveRoom = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid(), archived: z.boolean() }))
  .handler(async ({ data }) => {
    await setRoomArchived("local", data.id, data.archived);
    return { ok: true };
  });

export const updateRoomCleaningStatus = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.uuid(), status: z.enum(["clean", "dirty"]) }))
  .handler(async ({ data }) => {
    await setRoomCleaningStatus("local", data.id, data.status);
    return { ok: true };
  });

export const getIntegrationConfig = createServerFn({ method: "GET" }).handler(() => ({ habenUrl: env().HABEN_WEB_URL }));
