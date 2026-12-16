import { useCallback, useEffect, useId, useRef, useState } from "react";
import { dateFormatLabels, formatDate, parseDate, type DateFormat } from "../../lib/format.ts";
import type { FieldControlProps } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { DayPilotDatePicker } from "./DayPilotDatePicker.tsx";

export function FormattedDateInput({
  control,
  label,
  value,
  format,
  disabled,
  onChange,
}: {
  control: FieldControlProps;
  label: string;
  value: string;
  format: DateFormat;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(() => (value ? formatDate(value, format) : ""));
  const [pickerOpen, setPickerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pickerId = useId();
  const parsed = draft ? parseDate(draft, format) : null;

  const selectDate = useCallback((nextDate: string) => {
    setDraft(formatDate(nextDate, format));
    onChange(nextDate);
    setPickerOpen(false);
    inputRef.current?.focus();
  }, [format, onChange]);

  useEffect(() => {
    setDraft(value ? formatDate(value, format) : "");
  }, [format, value]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(draft && !parsed ? `Bitte das Datum im Format ${dateFormatLabels[format]} eingeben.` : "");
  }, [draft, format, parsed]);

  useEffect(() => {
    if (!pickerOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !wrapperRef.current?.contains(event.target)) setPickerOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setPickerOpen(false);
      inputRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (disabled) setPickerOpen(false);
  }, [disabled]);

  return (
    <div ref={wrapperRef} className="formatted-date-input">
      <input
        {...control}
        ref={inputRef}
        aria-label={label}
        aria-invalid={draft && !parsed ? true : control["aria-invalid"]}
        inputMode="numeric"
        autoComplete="off"
        placeholder={dateFormatLabels[format]}
        value={draft}
        required
        disabled={disabled}
        onClick={() => setPickerOpen(true)}
        onChange={(event) => {
          const nextDraft = event.target.value;
          const nextDate = parseDate(nextDraft, format);
          setDraft(nextDraft);
          if (nextDate) onChange(nextDate);
          else if (!nextDraft) onChange("");
        }}
      />
      <button
        type="button"
        className="formatted-date-picker-trigger"
        aria-label={`${label}: Datum auswählen`}
        aria-haspopup="dialog"
        aria-expanded={pickerOpen}
        aria-controls={pickerOpen ? pickerId : undefined}
        disabled={disabled}
        onClick={() => setPickerOpen((open) => !open)}
      >
        <Icon name="calendar" size={17} />
      </button>
      {pickerOpen && <DayPilotDatePicker id={pickerId} label={label} value={value} onSelect={selectDate} />}
    </div>
  );
}
