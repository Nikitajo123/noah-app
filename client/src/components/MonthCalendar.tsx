import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { markLabel, useDayMarks, type DaySource, type MarkLabels } from "../useDayMarks";
import { addMonths, dayText, monthKey } from "../format";
import { DayDot } from "./DayStrip";
import { IconBack, IconChevron, IconClose } from "./Icons";

const WEEKDAYS = ["P", "T", "S", "Č", "P", "S", "N"];

// Full month view for going further back or forward. Tapping a day picks it and closes.
// Days after `max` are shown but cannot be picked.
export default function MonthCalendar({
  selected,
  today,
  source,
  labels,
  max,
  onSelect,
  onClose,
}: {
  selected: string;
  today: string;
  source: DaySource;
  labels: MarkLabels;
  max?: string;
  onSelect: (day: string) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(monthKey(selected));
  const marks = useDayMarks(source, month);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const first = new Date(`${month}-01T00:00:00Z`);
  const blanks = (first.getUTCDay() + 6) % 7; // weeks start on Monday
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const days = Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const nextBlocked = !!max && addMonths(month, 1) > monthKey(max);

  return createPortal(
    <div className="cal-backdrop" onClick={onClose}>
      <div
        className="cal"
        role="dialog"
        aria-modal="true"
        aria-label="Koledar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cal-head">
          <button type="button" className="cal-nav" aria-label="Prejšnji mesec" onClick={() => setMonth(addMonths(month, -1))}>
            <IconBack />
          </button>
          <b>{dayText(`${month}-01`, { month: "long", year: "numeric" })}</b>
          <button
            type="button"
            className="cal-nav"
            aria-label="Naslednji mesec"
            disabled={nextBlocked}
            onClick={() => setMonth(addMonths(month, 1))}
          >
            <IconChevron />
          </button>
        </div>
        <div className="cal-grid">
          {WEEKDAYS.map((w, i) => (
            <span key={i} className="cal-wd" aria-hidden="true">{w}</span>
          ))}
          {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
          {days.map((d) => {
            const cls = ["cal-day", d === selected && "on", d === today && "today"].filter(Boolean).join(" ");
            return (
              <button
                key={d}
                type="button"
                className={cls}
                disabled={!!max && d > max}
                aria-pressed={d === selected}
                aria-label={`${dayText(d, { weekday: "long", day: "numeric", month: "long" })}${markLabel(d, marks, labels)}`}
                onClick={() => {
                  onSelect(d);
                  onClose();
                }}
              >
                {Number(d.slice(8))}
                <DayDot day={d} marks={marks} />
              </button>
            );
          })}
        </div>
        <div className="cal-foot">
          <button type="button" className="cal-today" onClick={() => { onSelect(today); onClose(); }}>
            Danes
          </button>
          <button type="button" className="cal-close" onClick={onClose}>
            <IconClose size={18} /> Zapri
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
