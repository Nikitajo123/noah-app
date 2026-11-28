import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { requireAuth, requireRole } from "../auth";
import { streamReportPdf } from "../pdf";
import { assignedProjectIds, inProjects, isManagerRole, requireManager } from "../permissions";

const r2 = (n: number) => Math.round(n * 100) / 100;
const hoursOf = (start: Date, end: Date) => (end.getTime() - start.getTime()) / 3600000;

const dateRe = /^\d{4}-\d{2}-\d{2}$/;

function dayInfo(date?: string) {
  const key = date ?? new Date().toLocaleDateString("sv-SE");
  const start = new Date(`${key}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { key, start, end, reportDate: new Date(`${key}T00:00:00.000Z`) };
}

// ---------- Pregled za vodjo ----------

export const overviewRouter = Router();
overviewRouter.use(requireAuth, requireManager);

const overviewQuery = z.object({
  date: z.string().regex(dateRe).optional(),
  projectId: z.string().optional(),
});

overviewRouter.get("/", async (req, res) => {
  const q = overviewQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });
  const { start, end } = dayInfo(q.data.date);
  const day = { gte: start, lt: end };

  const scope = await assignedProjectIds(req.user!);
  const orders = await prisma.workOrder.findMany({
    where: {
      ...inProjects(scope),
      ...(q.data.projectId ? { AND: [{ projectId: q.data.projectId }] } : {}),
      OR: [
        { timeEntries: { some: { startedAt: day } } },
        { dueDate: day },
        { status: "PROBLEM" },
      ],
    },
    include: {
      project: true,
      workers: { include: { user: { select: { id: true, name: true } } } },
      timeEntries: { where: { startedAt: day }, orderBy: { startedAt: "asc" } },
    },
    orderBy: { number: "asc" },
  });

  const rows = orders.flatMap((o) => {
    const people = o.workers.map((w) => w.user);
    const active = people.filter((p) => o.timeEntries.some((e) => e.userId === p.id));
    return (active.length ? active : people).map((p) => {
      const entries = o.timeEntries.filter((e) => e.userId === p.id);
      const running = entries.some((e) => !e.endedAt);
      const hours = entries
        .filter((e) => e.endedAt)
        .reduce((s, e) => s + hoursOf(e.startedAt, e.endedAt!), 0);
      return {
        workOrderId: o.id,
        number: o.number,
        worker: p,
        project: { id: o.project.id, name: o.project.name, location: o.project.location },
        arrival: entries[0]?.startedAt ?? null,
        departure: running ? null : entries[entries.length - 1]?.endedAt ?? null,
        hours: entries.length ? r2(hours) : null,
        status: o.status,
      };
    });
  });
  res.json(rows);
});

// ---------- Dnevno poročilo ----------

// scope: gradbišča the viewer may see (null = all).
export async function buildReport(userId: string, date?: string, scope: string[] | null = null) {
  const { key, start, end, reportDate } = dayInfo(date);
  const day = { gte: start, lt: end };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true },
  });
  if (!user) return null;

  const orders = await prisma.workOrder.findMany({
    where: {
      ...inProjects(scope),
      workers: { some: { userId } },
      OR: [
        { timeEntries: { some: { userId, startedAt: day } } },
        { workLogs: { some: { userId, createdAt: day } } },
        { photos: { some: { userId, takenAt: day } } },
        { dayStatuses: { some: { userId, date: reportDate } } },
      ],
    },
    include: {
      project: true,
      dayStatuses: { where: { userId, date: reportDate } },
      materials: { orderBy: { name: "asc" } },
      timeEntries: { where: { userId, startedAt: day }, orderBy: { startedAt: "asc" } },
      workLogs: { where: { userId, createdAt: day }, orderBy: { createdAt: "asc" } },
      photos: { where: { userId, takenAt: day }, orderBy: { takenAt: "asc" } },
    },
    orderBy: { number: "asc" },
  });

  const saved = await prisma.dailyReport.findUnique({
    where: { userId_date: { userId, date: reportDate } },
  });

  let totalHours = 0;
  const items = orders.map((o) => {
    const entries = o.timeEntries;
    const running = entries.some((e) => !e.endedAt);
    const hours = entries
      .filter((e) => e.endedAt)
      .reduce((s, e) => s + hoursOf(e.startedAt, e.endedAt!), 0);
    totalHours += hours;
    return {
      workOrderId: o.id,
      number: o.number,
      status: o.status,
      project: { name: o.project.name, location: o.project.location },
      arrival: entries[0]?.startedAt ?? null,
      departure: running ? null : entries[entries.length - 1]?.endedAt ?? null,
      hours: r2(hours),
      noHours: entries.length === 0,
      dayStatus: o.dayStatuses[0]
        ? { done: o.dayStatuses[0].done, note: o.dayStatuses[0].note }
        : null,
      logs: o.workLogs.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        note: l.note,
      })),
      materials: o.materials.map((m) => ({ name: m.name, usedQty: m.usedQty })),
      problems: o.workLogs.filter((l) => l.note).map((l) => l.note),
      photos: o.photos.map((p) => ({ id: p.id, kind: p.kind, path: p.path, takenAt: p.takenAt })),
    };
  });

  return {
    date: key,
    worker: user,
    status: saved?.status ?? "OSNUTEK",
    submittedAt: saved?.submittedAt ?? null,
    totalHours: r2(totalHours),
    orders: items,
  };
}

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

const reportQuery = z.object({
  date: z.string().regex(dateRe).optional(),
  userId: z.string().uuid().optional(),
});

reportsRouter.get("/", async (req, res) => {
  const q = reportQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });

  let userId = req.user!.id;
  let scope: string[] | null = null;
  if (isManagerRole(req.user!)) {
    if (!q.data.userId) return res.status(400).json({ error: "Manjka delavec" });
    userId = q.data.userId;
    scope = await assignedProjectIds(req.user!);
  }
  const report = await buildReport(userId, q.data.date, scope);
  if (!report) return res.status(404).json({ error: "Delavca ni" });
  res.json(report);
});

reportsRouter.get("/day", requireManager, async (req, res) => {
  const q = z.object({ date: z.string().regex(dateRe).optional() }).safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen datum" });
  const { start, end, reportDate } = dayInfo(q.data.date);
  const day = { gte: start, lt: end };

  const [te, wl, ph, saved] = await Promise.all([
    prisma.timeEntry.findMany({ where: { startedAt: day }, select: { userId: true }, distinct: ["userId"] }),
    prisma.workLog.findMany({ where: { createdAt: day }, select: { userId: true }, distinct: ["userId"] }),
    prisma.photo.findMany({ where: { takenAt: day }, select: { userId: true }, distinct: ["userId"] }),
    prisma.dailyReport.findMany({ where: { date: reportDate }, select: { userId: true } }),
  ]);
  const ids = new Set([...te, ...wl, ...ph, ...saved].map((r) => r.userId));
  const scope = await assignedProjectIds(req.user!);

  const rows = [];
  for (const userId of ids) {
    const r = await buildReport(userId, q.data.date, scope);
    if (!r || (r.orders.length === 0 && (r.status !== "ODDANO" || scope !== null))) continue;
    rows.push({
      userId,
      name: r.worker.name,
      status: r.status,
      submittedAt: r.submittedAt,
      totalHours: r.totalHours,
      orders: r.orders.length,
      photos: r.orders.reduce((s, o) => s + o.photos.length, 0),
      problem: r.orders.some((o) => o.status === "PROBLEM" || o.problems.length > 0),
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  res.json(rows);
});

reportsRouter.get("/pdf", async (req, res) => {
  const q = reportQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });

  let userId = req.user!.id;
  let scope: string[] | null = null;
  if (isManagerRole(req.user!)) {
    if (!q.data.userId) return res.status(400).json({ error: "Manjka delavec" });
    userId = q.data.userId;
    scope = await assignedProjectIds(req.user!);
  }
  const report = await buildReport(userId, q.data.date, scope);
  if (!report) return res.status(404).json({ error: "Delavca ni" });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="porocilo-${report.date}.pdf"`);
  const ids = report.orders.flatMap((o) => o.photos.map((p) => p.id));
  const files = await prisma.photoFile.findMany({ where: { photoId: { in: ids } } });
  const photoData = new Map(files.map((f) => [f.photoId, Buffer.from(f.data)]));
  streamReportPdf(report, res, photoData);
});

// Calendar dots for the own daily report: days of a month (YYYY-MM) with report content
// (same sources as buildReport) and days already submitted.
reportsRouter.get("/days", async (req, res) => {
  const q = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });
  const userId = req.user!.id;
  const first = new Date(`${q.data.month}-01T00:00:00.000Z`);
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  // Moments: a little wider than the month, then filtered by the Ljubljana day.
  const moments = { gte: new Date(first.getTime() - 86400000), lt: new Date(next.getTime() + 86400000) };
  const dates = { gte: first, lt: next };

  const [entries, logs, photos, statuses, reports] = await Promise.all([
    prisma.timeEntry.findMany({ where: { userId, startedAt: moments }, select: { startedAt: true } }),
    prisma.workLog.findMany({ where: { userId, createdAt: moments }, select: { createdAt: true } }),
    prisma.photo.findMany({ where: { userId, takenAt: moments }, select: { takenAt: true } }),
    prisma.orderDayStatus.findMany({ where: { userId, date: dates }, select: { date: true } }),
    prisma.dailyReport.findMany({ where: { userId, status: "ODDANO", date: dates }, select: { date: true } }),
  ]);

  const local = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Ljubljana" });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const worked = new Set([
    ...entries.map((e) => local(e.startedAt)),
    ...logs.map((l) => local(l.createdAt)),
    ...photos.map((p) => local(p.takenAt)),
    ...statuses.map((s) => iso(s.date)),
  ]);
  const inMonth = (k: string) => k.startsWith(q.data.month);
  res.json({
    worked: [...worked].filter(inMonth).sort(),
    submitted: reports.map((r) => iso(r.date)).sort(),
  });
});

reportsRouter.post("/submit", requireRole("DELAVEC"), async (req, res) => {
  const parsed = z.object({ date: z.string().regex(dateRe).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Napačni podatki" });
  const userId = req.user!.id;

  const running = await prisma.timeEntry.findFirst({ where: { userId, endedAt: null } });
  if (running) return res.status(400).json({ error: "Najprej končaj delo" });

  const { reportDate } = dayInfo(parsed.data.date);
  const saved = await prisma.dailyReport.upsert({
    where: { userId_date: { userId, date: reportDate } },
    update: { status: "ODDANO", submittedAt: new Date() },
    create: { userId, date: reportDate, status: "ODDANO", submittedAt: new Date() },
  });
  res.json(saved);
});