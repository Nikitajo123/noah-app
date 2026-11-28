import type { Role, Status, WorkOrder } from "./types";

export const ROLE_LABEL: Record<Role, string> = {
  VODJA: "Admin",
  VODJA_GRADBISC: "Vodja gradbišč",
  VODJA_DEL: "Vodja dela",
  DELAVEC: "Delavec",
};

export const STATUS_LABEL: Record<Status, string> = {
  NOV: "Novo",
  V_DELU: "V delu",
  ZAKLJUCEN: "Zaključen",
  PROBLEM: "Problem",
};

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("sl-SI", { hour: "2-digit", minute: "2-digit" });
}

export function formatDue(iso: string) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date(iso)) - day(new Date())) / 86400000);
  if (diff === 0) return "danes";
  if (diff === 1) return "jutri";
  if (diff === -1) return "včeraj";
  return new Date(iso).toLocaleDateString("sl-SI", { day: "numeric", month: "numeric" });
}

export function plannedText(o: WorkOrder) {
  return [
    o.plannedQty != null ? `${o.plannedQty} ${o.plannedUnit ?? ""}`.trim() : null,
    o.plannedHours != null ? `${o.plannedHours} ur` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export function formatHours(h: number) {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
// Calendar days as "YYYY-MM-DD" keys. Math runs in UTC so DST never shifts a day.
// Today in Ljubljana, whatever timezone the phone is set to.
export const todayKey = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Ljubljana" });

export function addDays(key: string, n: number) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// "YYYY-MM" of a day key, and month arithmetic on it.
export const monthKey = (key: string) => key.slice(0, 7);

export function addMonths(month: string, n: number) {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

export function dayText(key: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("sl-SI", { ...opts, timeZone: "UTC" });
}
