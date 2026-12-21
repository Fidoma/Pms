import { createFileRoute, redirect, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../components/NoticeBanner.tsx";
import { FormDialog } from "../components/pms/FormDialog.tsx";
import { HotelDashboard } from "../components/pms/HotelDashboard.tsx";
import { InvoiceDetails } from "../components/pms/InvoiceDetails.tsx";
import { PmsSettingsForm } from "../components/pms/PmsSettingsForm.tsx";
import { ReservationDetails } from "../components/pms/ReservationDetails.tsx";
import { ReservationForm } from "../components/pms/ReservationForm.tsx";
import { ReservationSchedule, type ScheduleSelection } from "../components/pms/ReservationSchedule.tsx";
import { RoomDashboard } from "../components/pms/RoomDashboard.tsx";
import { RoomForm } from "../components/pms/RoomForm.tsx";
import { ScheduleToolbar, reservationReference } from "../components/pms/ScheduleToolbar.tsx";
import { SideDialog } from "../components/pms/SideDialog.tsx";
import { TourismStatistics } from "../components/pms/TourismStatistics.tsx";
import { TerminalPaymentsDialog } from "../components/pms/TerminalPaymentsPage.tsx";
import { errorMessage, formatRoomCleaning } from "../lib/format.ts";
import type { Notice } from "../lib/use-action.ts";
import {
  archiveRoom,
  cancelPmsReservation,
  createPmsReservationInvoice,
  getReservationFormOptions,
  getReservationSchedule,
  getReservations,
  getPmsInvoices,
  getPmsInvoiceDetails,
  getRooms,
  getPmsTourismReport,
  updateRoomCleaningStatus,
} from "../server/functions/pms.ts";
import styles from "../styles/pms-schedule.css?url";
import { getAuthState, getIntegrationConfig } from "../server/functions/auth.ts";
import { authClient } from "../lib/auth-client.ts";
const searchSchema = z.object({ start: z.string().optional(), end: z.string().optional(), reservation: z.uuid().optional() });
const berlinDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
const roomNumberCollator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
const scheduleZoomLevels = [60, 75, 90, 100, 115, 130, 140] as const;
const scheduleZoomStorageKey = "pms.scheduleZoom";
export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const state = await getAuthState();
    if (!state.initialized) throw redirect({ to: "/setup" });
    if (!state.user) throw redirect({ to: "/login" });
    return { user: state.user };
  },
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const now = new Date();
    const currentDay = berlinDay();
    const tourismPeriod = { year: now.getFullYear(), month: now.getMonth() + 1 };
    const [schedule, options, reservations, rooms, invoices, tourism, integration] = await Promise.all([
      getReservationSchedule({ data: { start: deps.start, end: deps.end } }),
      getReservationFormOptions(),
      getReservations(),
      getRooms(),
      getPmsInvoices(),
      getPmsTourismReport({ data: tourismPeriod }),
      getIntegrationConfig(),
    ]);
    return { schedule, options, reservations, rooms, invoices, tourism, tourismPeriod, integration, currentDay };
  },
  head: () => ({
    meta: [{ title: "Belegungsplan · PMS" }],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "preload", href: "/vendor/daypilot/daypilot-all.min.js", as: "script" },
    ],
  }),
  errorComponent: PmsLoadError,
  component: SchedulePage,
});

function PmsLoadError({ error, reset }: ErrorComponentProps) {
  const message = errorMessage(error);
  const habenUnavailable = message.startsWith("Haben ist derzeit nicht erreichbar.");
  return (
    <section className="auth-page">
      <div className="card auth-card stack" role="alert">
        <h1>{habenUnavailable ? "Haben nicht erreichbar" : "PMS konnte nicht geladen werden"}</h1>
        <p className="muted">
          {habenUnavailable ? message : "Beim Laden des PMS ist ein Fehler aufgetreten. Details stehen im Server-Log."}
        </p>
        <button className="btn btn-primary" type="button" onClick={reset}>Erneut versuchen</button>
      </div>
    </section>
  );
}

type Reservation = Awaited<ReturnType<typeof getReservations>>[number];
type Invoice = Awaited<ReturnType<typeof getPmsInvoiceDetails>>;
function SchedulePage() {
  const { schedule, options, reservations, rooms: allRooms, invoices, tourism, tourismPeriod, integration, currentDay } = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  const cancel = useServerFn(cancelPmsReservation);
  const createInvoice = useServerFn(createPmsReservationInvoice);
  const loadInvoice = useServerFn(getPmsInvoiceDetails);
  const loadFormOptions = useServerFn(getReservationFormOptions);
  const setRoomArchived = useServerFn(archiveRoom);
  const setRoomStatus = useServerFn(updateRoomCleaningStatus);
  const [dialogOptions, setDialogOptions] = useState(options);
  const [selection, setSelection] = useState<ScheduleSelection | null>(null);
  const [creatingReservation, setCreatingReservation] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [selectedReservationId, setSelectedReservationId] = useState<string | null>(search.reservation ?? null);
  const [editingReservation, setEditingReservation] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [editingRoom, setEditingRoom] = useState(false);
  const [showingSettings, setShowingSettings] = useState(false);
  const [showingHotelStatistics, setShowingHotelStatistics] = useState(false);
  const [showingTourismStatistics, setShowingTourismStatistics] = useState(false);
  const [showingTerminalPayments, setShowingTerminalPayments] = useState(false);
  const [pendingRoomStatus, setPendingRoomStatus] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Reservation | null>(null);
  const [creatingInvoiceId, setCreatingInvoiceId] = useState<string | null>(null);
  const [viewingInvoice, setViewingInvoice] = useState<Invoice | null>(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [scheduleZoom, setScheduleZoom] = useState<number>(100);
  useEffect(() => {
    const saved = Number(window.localStorage.getItem(scheduleZoomStorageKey));
    if (scheduleZoomLevels.some((level) => level === saved)) setScheduleZoom(saved);
  }, []);
  const changeScheduleZoom = (direction: -1 | 1) => {
    const currentIndex = scheduleZoomLevels.findIndex((level) => level === scheduleZoom);
    const nextIndex = Math.max(0, Math.min(scheduleZoomLevels.length - 1, currentIndex + direction));
    const next = scheduleZoomLevels[nextIndex] ?? 100;
    setScheduleZoom(next);
    window.localStorage.setItem(scheduleZoomStorageKey, String(next));
  };
  const selectedReservation = reservations.find((reservation) => reservation.id === selectedReservationId) ?? null;
  const selectedInvoice = selectedReservation?.invoiceId ? invoices.find((invoice) => invoice.id === selectedReservation.invoiceId) : undefined;
  const selectedRoom = allRooms.find((room) => room.id === selectedRoomId) ?? null;
  const occupiedRoomIds = new Set(
    reservations
      .filter((reservation) => reservation.status === "confirmed")
      .flatMap((reservation) => reservation.items)
      .filter((item) => item.arrivalDate <= currentDay && item.departureDate > currentDay)
      .map((item) => item.roomId),
  );
  const urgentRoomOrder = (left: (typeof allRooms)[number], right: (typeof allRooms)[number]) => {
    const occupiedOrder = Number(occupiedRoomIds.has(right.id)) - Number(occupiedRoomIds.has(left.id));
    const cleaningOrder = (left.lastCleanedAt ? new Date(left.lastCleanedAt).getTime() : 0) - (right.lastCleanedAt ? new Date(right.lastCleanedAt).getTime() : 0);
    return occupiedOrder || cleaningOrder || roomNumberCollator.compare(left.number, right.number);
  };
  const openReservation = useCallback((reservationId: string) => {
    setEditingReservation(false);
    setSelectedReservationId(reservationId);
  }, []);
  const openRoom = useCallback((roomId: string) => {
    setEditingRoom(false);
    setSelectedRoomId(roomId);
  }, []);
  async function withFreshFormOptions(open: () => void) {
    try {
      setDialogOptions(await loadFormOptions());
      open();
      setNotice(null);
    } catch (cause) {
      setNotice({ tone: "danger", text: errorMessage(cause) });
    }
  }
  const selectRange = useCallback(
    (next: ScheduleSelection) =>
      void withFreshFormOptions(() => {
        setCreatingReservation(false);
        setSelection(next);
      }),
    [loadFormOptions],
  );
  async function cancelReservation(reservation: Reservation) {
    try {
      await cancel({ data: { id: reservation.id } });
      await router.invalidate();
      setConfirming(null);
      setSelectedReservationId(null);
      setNotice({ tone: "ok", text: "Reservierung storniert." });
    } catch (cause) {
      setNotice({ tone: "danger", text: errorMessage(cause) });
    }
  }
  async function invoiceReservation(reservation: Reservation) {
    setCreatingInvoiceId(reservation.id);
    try {
      const invoice = reservation.invoiceId
        ? await loadInvoice({ data: { id: reservation.invoiceId } })
        : await createInvoice({ data: { id: reservation.id } });
      setViewingInvoice(invoice);
      setSelectedReservationId(null);
      if (!reservation.invoiceId) await router.invalidate();
    } catch (cause) {
      setNotice({ tone: "danger", text: errorMessage(cause) });
    } finally {
      setCreatingInvoiceId(null);
    }
  }
  async function changeRoomArchive(roomId: string, archived: boolean) {
    try {
      await setRoomArchived({ data: { id: roomId, archived } });
      await router.invalidate();
      setSelectedRoomId(null);
      setNotice({ tone: "ok", text: archived ? "Zimmer archiviert." : "Zimmer wiederhergestellt." });
    } catch (cause) {
      setNotice({ tone: "danger", text: errorMessage(cause) });
    }
  }
  async function changeRoomStatus(roomId: string, status: "clean" | "dirty") {
    setPendingRoomStatus(roomId);
    try {
      await setRoomStatus({ data: { id: roomId, status } });
      await router.invalidate();
      if (status === "clean") {
        const room = allRooms.find((candidate) => candidate.id === roomId);
        setNotice({ tone: "ok", text: `Reinigung für Zimmer ${room?.number ?? ""} protokolliert.`.trim() });
      }
    } catch (cause) {
      setNotice({ tone: "danger", text: errorMessage(cause) });
    } finally {
      setPendingRoomStatus(null);
    }
  }

  return (
    <>
      <ScheduleToolbar
        reservations={reservations}
        query={query}
        onQuery={setQuery}
        onReservation={openReservation}
        onCreateReservation={() =>
          void withFreshFormOptions(() => {
            setSelection(null);
            setCreatingReservation(true);
          })
        }
        onCreateRoom={() => setCreatingRoom(true)}
        onSettings={() => void withFreshFormOptions(() => setShowingSettings(true))}
        onHotelStatistics={() => setShowingHotelStatistics(true)}
        onTourismStatistics={() => setShowingTourismStatistics(true)}
        onTerminalPayments={() => setShowingTerminalPayments(true)}
        scheduleZoom={scheduleZoom}
        onScheduleZoomOut={() => changeScheduleZoom(-1)}
        onScheduleZoomIn={() => changeScheduleZoom(1)}
        canScheduleZoomOut={scheduleZoom > scheduleZoomLevels[0]}
        canScheduleZoomIn={scheduleZoom < scheduleZoomLevels.at(-1)!}
        habenUrl={integration.habenUrl}
        onLogout={integration.authenticationEnabled ? async () => {
          await authClient.signOut();
          await router.navigate({ to: "/login" });
        } : undefined}
      />
      <NoticeBanner notice={notice} />
      {schedule.rooms.length === 0 ? (
        <section className="card schedule-empty">
          <h2>Noch keine Zimmer</h2>
          <p className="muted">Lege zuerst ein Zimmer an, damit es im Belegungsplan erscheint.</p>
          <button type="button" className="btn" onClick={() => setCreatingRoom(true)}>
            + Zimmer
          </button>
        </section>
      ) : (
        <ReservationSchedule
          data={schedule}
          scrollDays={options.scrollDays}
          zoom={scheduleZoom}
          onEvent={openReservation}
          onSelect={selectRange}
          onRoom={openRoom}
        />
      )}
      <div className="schedule-legend" aria-label="Legende">
        <span>
          <i className="schedule-legend-mark confirmed" aria-hidden="true" /> Bestätigt
        </span>
        <span>
          <i className="schedule-legend-mark canceled" aria-hidden="true" /> Storniert
        </span>
        <span>
          <i className="schedule-legend-mark paid" aria-hidden="true" /> Bezahlt
        </span>
        <span>
          <i className="schedule-legend-today" aria-hidden="true" /> Heute
        </span>
      </div>
      <section className="room-status" aria-labelledby="room-status-title">
        <h2 id="room-status-title">Zimmerstatus</h2>
        <div className="room-status-columns">
          {[
            { title: "Sauber", status: "clean" as const },
            { title: "Zu reinigen", status: "dirty" as const },
          ].map((group) => {
            const groupedRooms = allRooms.filter((room) => !room.archivedAt && room.cleaningStatus === group.status).sort(urgentRoomOrder);
            return (
              <div className="room-status-group" key={group.status}>
                <h3>
                  {group.title} <span>{groupedRooms.length}</span>
                </h3>
                <div className="room-status-list">
                  {groupedRooms.map((room) => (
                    <div className="room-status-entry" key={room.id}>
                      <button type="button" className="room-status-room" onClick={() => openRoom(room.id)}>
                        <strong>Zimmer {room.number}</strong>
                        <span>{occupiedRoomIds.has(room.id) ? "Belegt · " : ""}{formatRoomCleaning(room.lastCleanedAt, currentDay, options.dateFormat)}</span>
                      </button>
                      <div className="room-status-actions">
                        <button
                          type="button"
                          className="room-cleaned"
                          disabled={pendingRoomStatus === room.id}
                          title="Reinigung jetzt protokollieren"
                          onClick={() => void changeRoomStatus(room.id, "clean")}
                        >
                          ✓ Gereinigt
                        </button>
                        {group.status === "clean" && (
                          <button
                            type="button"
                            disabled={pendingRoomStatus === room.id}
                            title="Als zu reinigen markieren"
                            onClick={() => void changeRoomStatus(room.id, "dirty")}
                          >
                            Zu reinigen
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {groupedRooms.length === 0 && <p className="muted small">Keine Zimmer</p>}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <FormDialog
        open={creatingReservation || selection !== null}
        title="Neue Reservierung"
        onClose={() => {
          setCreatingReservation(false);
          setSelection(null);
        }}
      >
        <ReservationForm
          key={selection ? `${selection.roomId}-${selection.arrivalDate}-${selection.departureDate}` : "neu"}
          reservation={null}
          options={dialogOptions}
          prefill={selection ?? undefined}
          inDialog
          onDone={(nextNotice) => {
            setCreatingReservation(false);
            setSelection(null);
            setNotice(nextNotice);
          }}
        />
      </FormDialog>
      <FormDialog open={creatingRoom} title="Neues Zimmer" onClose={() => setCreatingRoom(false)}>
        <RoomForm
          room={null}
          inDialog
          onDone={(nextNotice) => {
            setCreatingRoom(false);
            setNotice(nextNotice);
          }}
        />
      </FormDialog>
      <SideDialog
        open={selectedReservation !== null}
        title={editingReservation ? "Reservierung bearbeiten" : (selectedReservation?.contactName ?? "Reservierung")}
        caption={
          selectedReservation
            ? `${reservationReference(selectedReservation.id)} · ${selectedReservation.status === "canceled" ? "Storniert" : "Bestätigt"}`
            : undefined
        }
        onClose={() => {
          setEditingReservation(false);
          setSelectedReservationId(null);
        }}
      >
        {selectedReservation &&
          (editingReservation ? (
            <ReservationForm
              key={selectedReservation.id}
              reservation={selectedReservation}
              options={dialogOptions}
              inDialog
              onDone={(nextNotice) => {
                setEditingReservation(false);
                if (nextNotice === null) setSelectedReservationId(null);
                setNotice(nextNotice);
              }}
            />
          ) : (
            <ReservationDetails
              reservation={selectedReservation}
              billingStatus={selectedInvoice?.listStatus ?? null}
              dateFormat={options.dateFormat}
              editingDisabled={selectedInvoice?.status === "final"}
              busy={creatingInvoiceId === selectedReservation.id}
              onEdit={() => void withFreshFormOptions(() => setEditingReservation(true))}
              onInvoice={() => void invoiceReservation(selectedReservation)}
              onCancel={() => setConfirming(selectedReservation)}
            />
          ))}
      </SideDialog>
      <SideDialog
        open={viewingInvoice !== null}
        title={viewingInvoice?.number ? `Rechnung ${viewingInvoice.number}` : "Rechnungsentwurf"}
        caption={viewingInvoice ? viewingInvoice.customer : undefined}
        onClose={() => setViewingInvoice(null)}
      >
        {viewingInvoice && <InvoiceDetails invoice={viewingInvoice} dateFormat={options.dateFormat} />}
      </SideDialog>
      <SideDialog
        open={selectedRoom !== null}
        title={editingRoom ? "Zimmer bearbeiten" : `Zimmer ${selectedRoom?.number ?? ""}`}
        caption={selectedRoom?.archivedAt ? "Archiviert" : "Aktiv"}
        onClose={() => {
          setEditingRoom(false);
          setSelectedRoomId(null);
        }}
      >
        {selectedRoom &&
          (editingRoom ? (
            <RoomForm
              key={selectedRoom.id}
              room={selectedRoom}
              inDialog
              onDone={(nextNotice) => {
                setEditingRoom(false);
                if (nextNotice === null) setSelectedRoomId(null);
                setNotice(nextNotice);
              }}
            />
          ) : (
            <RoomDashboard
              room={selectedRoom}
              busy={pendingRoomStatus === selectedRoom.id}
              onEdit={() => setEditingRoom(true)}
              onArchive={() => void changeRoomArchive(selectedRoom.id, true)}
              onCleaningStatus={(status) => void changeRoomStatus(selectedRoom.id, status)}
              today={currentDay}
              dateFormat={options.dateFormat}
              onReservation={(reservationId) => {
                setSelectedRoomId(null);
                openReservation(reservationId);
              }}
            />
          ))}
      </SideDialog>
      <FormDialog open={showingSettings} title="PMS-Einstellungen" onClose={() => setShowingSettings(false)}>
        <PmsSettingsForm
          options={dialogOptions}
          archivedRooms={allRooms.filter((room) => room.archivedAt)}
          onRestoreRoom={(roomId) => changeRoomArchive(roomId, false)}
          onDone={(nextNotice) => {
            setShowingSettings(false);
            setNotice(nextNotice);
          }}
        />
      </FormDialog>
      <FormDialog open={showingHotelStatistics} title="Hotelstatistik" onClose={() => setShowingHotelStatistics(false)}>
        <div className="hotel-dialog-content">
          <HotelDashboard />
          <div className="actions form-footer">
            <button type="button" className="btn" onClick={() => setShowingHotelStatistics(false)}>
              Schließen
            </button>
          </div>
        </div>
      </FormDialog>
      <FormDialog open={showingTourismStatistics} title="Tourismusstatistik" onClose={() => setShowingTourismStatistics(false)}>
        <div className="tourism-dialog-content">
          <TourismStatistics initial={tourism} year={tourismPeriod.year} month={tourismPeriod.month} />
          <div className="actions form-footer">
            <button type="button" className="btn" onClick={() => setShowingTourismStatistics(false)}>
              Schließen
            </button>
          </div>
        </div>
      </FormDialog>
      <TerminalPaymentsDialog open={showingTerminalPayments} onClose={() => setShowingTerminalPayments(false)} />
      <ConfirmDialog
        open={confirming !== null}
        title="Reservierung stornieren?"
        confirmLabel="Stornieren"
        danger
        facts={
          confirming
            ? [
                { label: "Kunde", value: confirming.contactName },
                { label: "Zimmer", value: confirming.items.map((item) => item.roomNumber).join(", ") },
              ]
            : undefined
        }
        onClose={() => setConfirming(null)}
        onConfirm={() => confirming && void cancelReservation(confirming)}
      >
        <p>Die Stornierung ist dauerhaft. Der Zeitraum wird für neue Reservierungen wieder freigegeben.</p>
      </ConfirmDialog>
    </>
  );
}
