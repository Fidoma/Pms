import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FieldControlProps } from "../Field.tsx";
import { Icon } from "../Icon.tsx";

export interface RoomPickerOption {
  id: string;
  number: string;
  name: string;
  capacity: number;
  rates: { occupancy: number; unitPrice: number }[];
}

export function RoomNumberInput({
  control,
  label,
  position,
  rooms,
  roomId,
  disabled,
  onPick,
}: {
  control: FieldControlProps;
  label: string;
  position: number;
  rooms: RoomPickerOption[];
  roomId: string;
  disabled: boolean;
  onPick: (room: RoomPickerOption | null) => void;
}) {
  const selected = rooms.find((room) => room.id === roomId);
  const [draft, setDraft] = useState(selected?.number ?? "");
  const [dialogOpen, setDialogOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const match = rooms.find((room) => room.number.trim() === draft.trim());

  useEffect(() => {
    setDraft(selected?.number ?? "");
  }, [selected?.number]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(draft.trim() && !match ? "Bitte eine vorhandene Zimmernummer auswählen." : "");
  }, [draft, match]);

  return (
    <>
      <div className="room-number-input">
        <input
          {...control}
          ref={inputRef}
          aria-label={label}
          aria-invalid={draft.trim() && !match ? true : control["aria-invalid"]}
          inputMode="numeric"
          autoComplete="off"
          placeholder="Nr."
          value={draft}
          required
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            const nextRoom = rooms.find((room) => room.number.trim() === next.trim());
            setDraft(next);
            if (!next.trim()) onPick(null);
            else if (nextRoom && nextRoom.id !== roomId) onPick(nextRoom);
          }}
        />
        <button
          type="button"
          className="room-picker-trigger"
          aria-label={`${label} auswählen`}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => setDialogOpen(true)}
        >
          <Icon name="overview" size={17} />
        </button>
      </div>
      {dialogOpen && (
        <RoomPickerDialog
          rooms={rooms}
          selectedRoomId={roomId}
          position={position}
          onPick={(room) => {
            setDraft(room.number);
            onPick(room);
            setDialogOpen(false);
            inputRef.current?.focus();
          }}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </>
  );
}

function RoomPickerDialog({
  rooms,
  selectedRoomId,
  position,
  onPick,
  onClose,
}: {
  rooms: RoomPickerOption[];
  selectedRoomId: string;
  position: number;
  onPick: (room: RoomPickerOption) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return createPortal(
    <dialog ref={dialog} className="room-picker-dialog" aria-labelledby="room-picker-title" onClose={onClose}>
      <header>
        <div>
          <h2 id="room-picker-title">Zimmer auswählen</h2>
          <span>Position {position}</span>
        </div>
        <button type="button" className="icon-btn icon-btn-plain" aria-label="Zimmerauswahl schließen" onClick={onClose}>
          ×
        </button>
      </header>
      {rooms.length > 0 ? (
        <div className="room-picker-grid">
          {rooms.map((room, index) => (
            <button
              type="button"
              key={room.id}
              className={room.id === selectedRoomId ? "selected" : undefined}
              aria-pressed={room.id === selectedRoomId}
              title={room.name ? `Zimmer ${room.number} · ${room.name}` : `Zimmer ${room.number}`}
              autoFocus={room.id === selectedRoomId || (!selectedRoomId && index === 0)}
              onClick={() => onPick(room)}
            >
              {room.number}
            </button>
          ))}
        </div>
      ) : (
        <p className="room-picker-empty">Keine Zimmer vorhanden.</p>
      )}
    </dialog>,
    document.body,
  );
}
