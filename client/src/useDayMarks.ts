import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

// Calendar dots. todo = orange dot, done = green dot.
// orders: days with orders (todo). reports: days worked but not submitted (todo) and submitted (done).
export type DaySource = "orders" | "reports";
export type DayMarks = { todo: Set<string>; done: Set<string> };

export function useDayMarks(source: DaySource, month: string): DayMarks {
  const orders = useQuery({
    queryKey: ["order-days", month],
    queryFn: () => api<string[]>(`/work-orders/days?month=${month}`),
    staleTime: 60_000,
    enabled: source === "orders",
  });
  const reports = useQuery({
    queryKey: ["report-days", month],
    queryFn: () => api<{ worked: string[]; submitted: string[] }>(`/reports/days?month=${month}`),
    staleTime: 60_000,
    enabled: source === "reports",
  });
  if (source === "orders") return { todo: new Set(orders.data ?? []), done: new Set() };
  const done = new Set(reports.data?.submitted ?? []);
  return { todo: new Set((reports.data?.worked ?? []).filter((d) => !done.has(d))), done };
}

export type MarkLabels = { todo: string; done: string };

// Screen reader suffix for a day button.
export function markLabel(day: string, marks: DayMarks, labels: MarkLabels) {
  if (marks.done.has(day)) return `, ${labels.done}`;
  if (marks.todo.has(day)) return `, ${labels.todo}`;
  return "";
}

export const mergeMarks = (a: DayMarks, b: DayMarks): DayMarks => ({
  todo: new Set([...a.todo, ...b.todo]),
  done: new Set([...a.done, ...b.done]),
});
