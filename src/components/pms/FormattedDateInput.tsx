import { useEffect, useRef, useState } from "react";
import { dateFormatLabels, formatDate, parseDate, type DateFormat } from "../../lib/format.ts";
import type { FieldControlProps } from "../Field.tsx";
import { Icon } from "../Icon.tsx";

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
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const parsed = draft ? parseDate(draft, format) : null;

  function openPicker() {
    if (disabled) return;
    const picker = pickerRef.current;
    if (!picker) return;
    try {
      picker.showPicker();
    } catch {
      picker.click();
    }
  }

  useEffect(() => {
    setDraft(value ? formatDate(value, format) : "");
  }, [format, value]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(draft && !parsed ? `Bitte das Datum im Format ${dateFormatLabels[format]} eingeben.` : "");
  }, [draft, format, parsed]);

  return (
    <div className="formatted-date-input">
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
        onClick={openPicker}
        onChange={(event) => {
          const nextDraft = event.target.value;
          const nextDate = parseDate(nextDraft, format);
          setDraft(nextDraft);
          if (nextDate) onChange(nextDate);
          else if (!nextDraft) onChange("");
        }}
      />
      <input
        ref={pickerRef}
        className="formatted-date-native-picker"
        type="date"
        value={value}
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onChange={(event) => {
          const nextDate = event.target.value;
          setDraft(nextDate ? formatDate(nextDate, format) : "");
          onChange(nextDate);
        }}
      />
      <button
        type="button"
        className="formatted-date-picker-trigger"
        aria-label={`${label}: Datum auswählen`}
        disabled={disabled}
        onClick={openPicker}
      >
        <Icon name="calendar" size={17} />
      </button>
    </div>
  );
}
