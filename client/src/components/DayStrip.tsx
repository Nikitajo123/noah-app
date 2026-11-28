import { useEffect, useRef } from "react";
import { addDays, dayText } from "../format";
import { markLabel, type DayMarks, type MarkLabels } from "../useDayMarks";

const RANGE = 7;

export function DayDot({ day, marks }: { day: string; marks: DayMarks }) {
  const cls = marks.done.has(day) ? "dstrip-dot done" : marks.todo.has(day) ? "dstrip-dot" : "dstrip-dot off";
  return <i className={cls} aria-hidden="true" />;
}

// A row of big day buttons around the selected day (±7, never after `max`).
export default function DayStrip({
  selected,
  today,
  marks,
  labels,
  max,
  onSelect,
}: {
  selected: string;
  today: string;
  marks: DayMarks;
  labels: MarkLabels;
  max?: string;
  onSelect: (day: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const days = Array.from({ length: RANGE * 2 + 1 }, (_, i) => addDays(selected, i - RANGE)).filter(
    (d) => !max || d <= max
  );

  // Keep the selected day in the middle of the strip (or at the end when later days are hidden).
  useEffect(() => {
    const strip = ref.current;
    const on = strip?.querySelector<HTMLElement>(".on");
    if (!strip || !on) return;
    const offset = on.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    strip.scrollLeft += offset - (strip.clientWidth - on.offsetWidth) / 2;
  }, [selected]);

  return (
    <div className="dstrip" ref={ref} role="group" aria-label="Izberi dan">
      {days.map((d) => {
        const cls = ["dstrip-day", d === selected && "on", d === today && "today"].filter(Boolean).join(" ");
        return (
          <button
            key={d}
            type="button"
            className={cls}
            aria-pressed={d === selected}
            aria-label={`${dayText(d, { weekday: "long", day: "numeric", month: "long" })}${d === today ? ", danes" : ""}${markLabel(d, marks, labels)}`}
            onClick={() => onSelect(d)}
          >
            <span className="dstrip-name">{dayText(d, { weekday: "short" }).replace(".", "")}</span>
            <span className="dstrip-num">{Number(d.slice(8))}</span>
            <DayDot day={d} marks={marks} />
          </button>
        );
      })}
    </div>
  );
}
