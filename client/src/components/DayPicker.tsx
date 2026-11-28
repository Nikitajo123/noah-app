import { useState } from "react";
import { addDays, dayText, monthKey, todayKey } from "../format";
import { mergeMarks, useDayMarks, type DaySource, type MarkLabels } from "../useDayMarks";
import DayStrip from "./DayStrip";
import MonthCalendar from "./MonthCalendar";

// Month label + Danes/Koledar buttons + day strip + month calendar.
// Shared by the worker's Nalogi and Poročilo pages.
export default function DayPicker({
  day,
  onSelect,
  source,
  labels,
  max,
}: {
  day: string;
  onSelect: (day: string) => void;
  source: DaySource;
  labels: MarkLabels;
  max?: string;
}) {
  const today = todayKey();
  const [calendar, setCalendar] = useState(false);

  // The strip can span two months.
  const marks = mergeMarks(
    useDayMarks(source, monthKey(addDays(day, -7))),
    useDayMarks(source, monthKey(addDays(day, 7)))
  );

  return (
    <>
      <div className="dbar">
        <b>{dayText(day, { month: "long", year: "numeric" })}</b>
        <div className="dbar-actions">
          {day !== today && (
            <button type="button" className="dbar-btn" onClick={() => onSelect(today)}>
              Danes
            </button>
          )}
          <button type="button" className="dbar-btn" onClick={() => setCalendar(true)}>
            Koledar
          </button>
        </div>
      </div>
      <DayStrip selected={day} today={today} marks={marks} labels={labels} max={max} onSelect={onSelect} />
      {calendar && (
        <MonthCalendar
          selected={day}
          today={today}
          source={source}
          labels={labels}
          max={max}
          onSelect={onSelect}
          onClose={() => setCalendar(false)}
        />
      )}
    </>
  );
}
