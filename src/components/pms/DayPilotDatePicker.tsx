import { useEffect, useRef, useState } from "react";
import {
  loadDayPilot,
  type DayPilotNavigatorInstance,
  type DayPilotNavigatorSelectionArgs,
} from "./daypilot-loader.ts";

export function DayPilotDatePicker({
  id,
  label,
  value,
  onSelect,
}: {
  id: string;
  label: string;
  value: string;
  onSelect: (value: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const navigator = useRef<DayPilotNavigatorInstance | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setError(false);
    void loadDayPilot()
      .then((DayPilot) => {
        if (!active || !container.current) return;
        navigator.current?.dispose?.();
        container.current.replaceChildren();
        const instance = new DayPilot.Navigator(container.current, {
          locale: "de-de",
          selectMode: "Day",
          startDate: value || DayPilot.Date.today(),
          selectionDay: value || DayPilot.Date.today(),
          showMonths: 1,
          skipMonths: 1,
          weekStarts: 1,
          cellWidth: 34,
          cellHeight: 34,
          titleHeight: 38,
          dayHeaderHeight: 26,
          showToday: true,
          todayText: "Heute",
          todayHeight: 38,
          onTimeRangeSelected: (args: DayPilotNavigatorSelectionArgs) => {
            onSelect(args.day.toString("yyyy-MM-dd"));
          },
        });
        navigator.current = instance;
        instance.init();
      })
      .catch(() => active && setError(true));

    return () => {
      active = false;
      navigator.current?.dispose?.();
      navigator.current = null;
      container.current?.replaceChildren();
    };
  }, [onSelect, value]);

  return (
    <div id={id} className="formatted-date-picker-popup" role="dialog" aria-label={`${label}: Datum auswählen`}>
      {error ? (
        <p className="formatted-date-picker-error">Der Kalender konnte nicht geladen werden.</p>
      ) : (
        <div ref={container} />
      )}
    </div>
  );
}
