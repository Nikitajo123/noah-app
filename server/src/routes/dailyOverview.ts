import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { requireAuth } from "../auth";
import { assignedProjectIds, inProjects, requireManager } from "../permissions";

// Dnevni pregled: per gradbišče, each naloga's worker states for one day, plus open
// nalogi carried over from earlier days. Scoped to the viewer's gradbišča.
export const dailyOverviewRouter = Router();
dailyOverviewRouter.use(requireAuth, requireManager);

const person = { select: { id: true, name: true } } as const;
const r2 = (n: number) => Math.round(n * 100) / 100;

function dayInfo(key: string) {
  const start = new Date(`${key}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end, reportDate: new Date(`${key}T00:00:00.000Z`) };
}

const closedChange = { field: "status", new: "ZAKLJUCEN" };
const daysBetween = (from: Date, to: Date) => Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000));

type Group = {
  id: string;
  name: string;
  location: string;
  orders: unknown[];
  open: unknown[];
};

dailyOverviewRouter.get("/", async (req, res) => {
  const q = z
    .object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      projectId: z.string().uuid().optional(),
    })
    .safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });

  const date = q.data.date ?? new Date().toLocaleDateString("sv-SE");
  const { start, end, reportDate } = dayInfo(date);
  const day = { gte: start, lt: end };
  const scope = await assignedProjectIds(req.user!);
  const where = {
    ...inProjects(scope),
    ...(q.data.projectId ? { AND: [{ projectId: q.data.projectId }] } : {}),
  };

  const [dayOrders, openOrders] = await Promise.all([
    prisma.workOrder.findMany({
      where: {
        ...where,
        OR: [
          { workDate: reportDate },
          { dayStatuses: { some: { date: reportDate } } },
          { timeEntries: { some: { startedAt: day } } },
          { photos: { some: { takenAt: day } } },
        ],
      },
      include: {
        project: true,
        workers: { include: { user: person } },
        dayStatuses: { where: { date: reportDate } },
        timeEntries: { where: { startedAt: day } },
        photos: { where: { takenAt: day }, select: { userId: true } },
        _count: { select: { timeEntries: true } },
      },
      orderBy: { number: "asc" },
    }),
    // Open on that day: planned earlier and not closed yet, or closed only after that day
    // (closing is recorded as a manager status edit or as the last worker DA).
    prisma.workOrder.findMany({
      where: {
        ...where,
        workDate: { lt: reportDate },
        OR: [
          { status: { not: "ZAKLJUCEN" } },
          { edits: { some: { createdAt: { gte: end }, changes: { array_contains: [closedChange] } } } },
          { dayLogs: { some: { done: true, createdAt: { gte: end } } } },
        ],
      },
      include: {
        project: true,
        workers: { include: { user: person } },
        edits: {
          where: { changes: { array_contains: [closedChange] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { createdAt: true },
        },
        dayLogs: { where: { done: true }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
        dayStatuses: {
          where: { note: { not: null }, date: { lte: reportDate } },
          orderBy: [{ date: "desc" }, { updatedAt: "desc" }],
          take: 1,
          include: { user: person },
        },
      },
      orderBy: { workDate: "asc" },
    }),
  ]);

  const groups = new Map<string, Group>();
  const groupOf = (p: { id: string; name: string; location: string }) => {
    let g = groups.get(p.id);
    if (!g) {
      g = { id: p.id, name: p.name, location: p.location, orders: [], open: [] };
      groups.set(p.id, g);
    }
    return g;
  };

  // An order worked on that day is shown only once, under that day.
  const shownOnDay = new Set(dayOrders.map((o) => o.id));
  const workDayStart = (d: Date) => new Date(d.toLocaleDateString("sv-SE") + "T00:00:00");

  for (const o of dayOrders) {
    groupOf(o.project).orders.push({
      id: o.id,
      number: o.number,
      description: o.description,
      status: o.status,
      // Planned for an earlier day and still being worked on: how many days it has been open.
      openDays: o.workDate < reportDate ? daysBetween(workDayStart(o.workDate), start) : null,
      noHours: o._count.timeEntries === 0,
      photos: o.photos.length,
      workers: o.workers.map(({ user }) => {
        const s = o.dayStatuses.find((d) => d.userId === user.id);
        const entries = o.timeEntries.filter((e) => e.userId === user.id);
        const hours = entries
          .filter((e) => e.endedAt)
          .reduce((sum, e) => sum + (e.endedAt!.getTime() - e.startedAt.getTime()) / 3600000, 0);
        return {
          id: user.id,
          name: user.name,
          state: s ? (s.done ? "DONE" : "NOT_DONE") : "NONE",
          note: s?.note ?? null,
          photos: o.photos.filter((p) => p.userId === user.id).length,
          hours: entries.length ? r2(hours) : null,
          running: entries.some((e) => !e.endedAt),
        };
      }),
    });
  }

  for (const o of openOrders) {
    if (shownOnDay.has(o.id)) continue;
    const last = o.dayStatuses[0];
    // Closed now but still open on that day: when it was closed (latest close event).
    const closedAt =
      o.status === "ZAKLJUCEN"
        ? ([o.edits[0]?.createdAt, o.dayLogs[0]?.createdAt]
            .filter((d): d is Date => !!d)
            .sort((a, b) => b.getTime() - a.getTime())[0] ?? null)
        : null;
    groupOf(o.project).open.push({
      id: o.id,
      number: o.number,
      description: o.description,
      status: o.status,
      workDate: o.workDate,
      daysOpen: daysBetween(workDayStart(o.workDate), start),
      closedAt,
      workers: o.workers.map((w) => w.user.name),
      lastNote: last
        ? { text: last.note, date: last.date, by: last.user.name, done: last.done }
        : null,
    });
  }

  res.json({
    date,
    projects: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "sl")),
  });
});
