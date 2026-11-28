import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { requireAuth, requireRole, type AuthUser } from "../auth";
import { isAssigned } from "../access";
import { closeIfAllDone, dayDate, toDay, todayDate } from "../dayStatus";
import {
  assignedProjectIds,
  canManageProject,
  inProjects,
  requireAdmin,
  requireManager,
  scopedOrder,
} from "../permissions";

export const workOrdersRouter = Router();
workOrdersRouter.use(requireAuth);

export const person = { select: { id: true, name: true } } as const;

export const listInclude = {
  project: true,
  workers: { include: { user: person } },
  materials: { orderBy: { name: "asc" } },
} as const;

type WithWorkers = { workers: { user: { id: string; name: string } }[] };

// The API returns `workers` (list) and `worker` (all names joined, for simple lists).
export function shape<T extends WithWorkers>(order: T) {
  const { workers, ...rest } = order;
  const list = workers.map((w) => w.user);
  return {
    ...rest,
    workers: list,
    worker: { id: list[0]?.id ?? "", name: list.map((w) => w.name).join(", ") },
  };
}

const listQuery = z.object({
  status: z.enum(["open", "NOV", "V_DELU", "ZAKLJUCEN", "PROBLEM"]).optional(),
  projectId: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// Orders this user may see: a worker only his own, a manager those in his gradbišča.
async function scopeWhere(user: AuthUser): Promise<any> {
  if (user.role === "DELAVEC") return { workers: { some: { userId: user.id } } };
  return inProjects(await assignedProjectIds(user));
}

workOrdersRouter.get("/", async (req, res) => {
  const q = listQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });
  const { status, projectId, date } = q.data;

  const where = await scopeWhere(req.user!);
  // A projectId filter must stay inside the scope above, so it is combined with AND.
  if (projectId) where.AND = [{ projectId }];
  if (status === "open") where.status = { not: "ZAKLJUCEN" };
  else if (status) where.status = status;
  // date = Datum dela: only orders planned for that day.
  if (date) where.workDate = dayDate(date);

  const orders = await prisma.workOrder.findMany({
    where,
    include: listInclude,
    orderBy: date ? { number: "asc" } : { dueDate: "asc" },
  });
  res.json(orders.map(shape));
});

// Days of one month (YYYY-MM) that have orders for this user, for the calendar dots.
workOrdersRouter.get("/days", async (req, res) => {
  const q = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Napačen filter" });
  const start = dayDate(`${q.data.month}-01`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);

  const rows = await prisma.workOrder.findMany({
    where: { ...(await scopeWhere(req.user!)), workDate: { gte: start, lt: end } },
    select: { workDate: true },
    distinct: ["workDate"],
    orderBy: { workDate: "asc" },
  });
  res.json(rows.map((r) => r.workDate.toISOString().slice(0, 10)));
});

workOrdersRouter.get("/:id", async (req, res) => {
  const id = req.params.id as string;
  const isWorker = req.user!.role === "DELAVEC";
  const order = await prisma.workOrder.findUnique({
    where: { id },
    include: {
      ...listInclude,
      manager: person,
      timeEntries: {
        where: isWorker ? { userId: req.user!.id } : {},
        orderBy: { startedAt: "asc" },
        include: {
          user: person,
          edits: { orderBy: { createdAt: "asc" }, include: { editedBy: person } },
        },
      },
      workLogs: { orderBy: { createdAt: "asc" }, include: { user: person } },
      photos: { orderBy: { takenAt: "asc" } },
      notes: { orderBy: { createdAt: "asc" }, include: { author: person } },
      dayStatuses: {
        where: isWorker ? { userId: req.user!.id } : {},
        orderBy: [{ date: "desc" }, { updatedAt: "desc" }],
        include: { user: person },
      },
      dayLogs: {
        where: isWorker ? { userId: req.user!.id } : {},
        orderBy: { createdAt: "asc" },
        include: { user: person },
      },
      // Workers get an empty list: the edit history is for managers.
      edits: {
        where: isWorker ? { id: "" } : {},
        orderBy: { createdAt: "asc" },
        include: { editedBy: person },
      },
    },
  });
  if (!order) return res.status(404).json({ error: "Naloga ni" });
  if (isWorker && !order.workers.some((w) => w.user.id === req.user!.id)) {
    return res.status(403).json({ error: "Ni dovoljenja" });
  }
  if (!isWorker && !(await canManageProject(req.user!, order.projectId))) {
    return res.status(404).json({ error: "Naloga ni" });
  }
  res.json(shape(order));
});

const createSchema = z.object({
  number: z.string().min(1).optional(),
  projectId: z.string().uuid(),
  workerIds: z.array(z.string().uuid()).min(1),
  description: z.string().min(1),
  plannedQty: z.number().optional(),
  plannedUnit: z.string().optional(),
  plannedHours: z.number().optional(),
  dueDate: z.coerce.date(),
  workDate: z.coerce.date().transform(toDay),
  materials: z
    .array(z.string())
    .default([])
    .transform((list) => list.map((m) => m.trim()).filter(Boolean)),
});

async function nextNumber() {
  const year = new Date().getFullYear();
  const last = await prisma.workOrder.findFirst({
    where: { number: { startsWith: `${year}-` } },
    orderBy: { number: "desc" },
  });
  const n = last ? parseInt(last.number.split("-")[1], 10) + 1 : 1;
  return `${year}-${String(n).padStart(5, "0")}`;
}

workOrdersRouter.post("/", requireManager, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Napačni podatki", details: parsed.error.issues });
  }
  if (!(await canManageProject(req.user!, parsed.data.projectId))) {
    return res.status(403).json({ error: "Ni dovoljenja za to gradbišče" });
  }
  const { materials, number, workerIds, ...data } = parsed.data;

  const ids = [...new Set(workerIds)];
  const found = await prisma.user.count({ where: { id: { in: ids }, role: "DELAVEC" } });
  if (found !== ids.length) return res.status(400).json({ error: "Izberi delavce" });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const order = await prisma.workOrder.create({
        data: {
          ...data,
          number: number ?? (await nextNumber()),
          managerId: req.user!.id,
          workers: { create: ids.map((userId) => ({ userId })) },
          materials: { create: materials.map((name) => ({ name })) },
        },
        include: listInclude,
      });
      return res.status(201).json(shape(order));
    } catch {
      if (number) break;
    }
  }
  res.status(409).json({ error: "Naloga ni bilo mogoče ustvariti. Preveri podatke." });
});

const noteSchema = z.object({ text: z.string().trim().min(1).max(1000) });

workOrdersRouter.post("/:id/notes", requireManager, async (req, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Vnesi besedilo" });
  const id = req.params.id as string;
  const order = await scopedOrder(req.user!, id);
  if (!order) return res.status(404).json({ error: "Naloga ni" });
  const note = await prisma.orderNote.create({
    data: { workOrderId: id, authorId: req.user!.id, text: parsed.data.text },
  });
  res.status(201).json(note);
});

workOrdersRouter.post("/:id/resolve", requireManager, async (req, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Vnesi, kako je bila težava rešena" });
  const id = req.params.id as string;
  const order = await scopedOrder(req.user!, id);
  if (!order) return res.status(404).json({ error: "Naloga ni" });
  if (order.status !== "PROBLEM") {
    return res.status(400).json({ error: "Naloga nima prijavljene težave" });
  }
  await prisma.$transaction([
    prisma.orderNote.create({
      data: { workOrderId: id, authorId: req.user!.id, text: parsed.data.text, resolved: true },
    }),
    prisma.workOrder.update({ where: { id }, data: { status: "V_DELU" } }),
  ]);
  res.json({ ok: true });
});

workOrdersRouter.delete("/:id", requireAdmin, async (req, res) => {
  const id = req.params.id as string;
  const order = await prisma.workOrder.findUnique({ where: { id } });
  if (!order) return res.status(404).json({ error: "Naloga ni" });
  await prisma.$transaction([
    prisma.material.deleteMany({ where: { workOrderId: id } }),
    prisma.timeEntry.deleteMany({ where: { workOrderId: id } }),
    prisma.workLog.deleteMany({ where: { workOrderId: id } }),
    prisma.photo.deleteMany({ where: { workOrderId: id } }),
    prisma.workOrder.delete({ where: { id } }),
  ]);
  res.json({ ok: true });
});

// Status changes a worker may make directly. A worker closes an order only through the
// daily DA (photo of the finished work required, every worker DA), see saveDayStatus.
const transitions: Record<string, string[]> = {
  NOV: ["V_DELU"],
  V_DELU: ["PROBLEM"],
  PROBLEM: ["V_DELU"],
  ZAKLJUCEN: [],
};

const statusSchema = z.object({
  status: z.enum(["V_DELU", "PROBLEM"]),
});

workOrdersRouter.patch("/:id/status", requireRole("DELAVEC"), async (req, res) => {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Napačen status" });

  const id = req.params.id as string;
  const userId = req.user!.id;
  const order = await prisma.workOrder.findUnique({ where: { id } });
  if (!order || !(await isAssigned(id, userId))) {
    return res.status(404).json({ error: "Naloga ni" });
  }
  if (!transitions[order.status].includes(parsed.data.status)) {
    return res.status(400).json({ error: "Ta prehod ni dovoljen" });
  }

  const updated = await prisma.workOrder.update({
    where: { id },
    data: { status: parsed.data.status },
  });
  res.json(updated);
});
const dayStatusSchema = z.object({
  id: z.string().uuid().optional(),
  done: z.boolean().optional(),
  note: z.string().max(2000).nullable().optional(),
});

async function saveDayStatus(req: Request, res: Response) {
  const parsed = dayStatusSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Napačni podatki" });
  const id = req.params.id as string;
  const userId = req.user!.id;

  const order = await prisma.workOrder.findUnique({ where: { id } });
  if (!order || !(await isAssigned(id, userId))) {
    return res.status(404).json({ error: "Naloga ni" });
  }
  if (order.status === "NOV") {
    return res.status(400).json({ error: "Najprej začni delovni nalog" });
  }

  const date = todayDate();
  const key = { workOrderId_userId_date: { workOrderId: id, userId, date } };
  const existing = await prisma.orderDayStatus.findUnique({ where: key });

  const done = parsed.data.done ?? existing?.done;
  if (done === undefined) return res.status(400).json({ error: "Izberi DA ali NE" });
  const note =
    parsed.data.note !== undefined ? parsed.data.note?.trim() || null : (existing?.note ?? null);
  if (!done && !note) {
    return res.status(400).json({ error: "Vnesi, zakaj ni narejeno in kaj ostane" });
  }
  // A finished order needs at least one photo of the finished work from this worker.
  if (done && !existing?.done) {
    const finalPhotos = await prisma.photo.count({ where: { workOrderId: id, userId, kind: "KONCANO" } });
    if (finalPhotos === 0) {
      return res.status(400).json({ error: "Najprej dodaj fotografijo končanega dela" });
    }
  }
  if (done && order.status !== "ZAKLJUCEN") {
    const mine = await prisma.timeEntry.findFirst({
      where: { workOrderId: id, userId, endedAt: null },
    });
    if (mine) return res.status(400).json({ error: "Najprej končaj delo" });
  }

  const result = await prisma.$transaction(async (tx) => {
    const status = await tx.orderDayStatus.upsert({
      where: key,
      update: { done, note },
      create: {
        ...(parsed.data.id ? { id: parsed.data.id } : {}),
        workOrderId: id,
        userId,
        date,
        done,
        note,
      },
    });
    if (!existing || existing.done !== done) {
      await tx.orderDayStatusLog.create({ data: { workOrderId: id, userId, date, done, note } });
    }
    let reopened = false;
    let closed = false;
    if (done) {
      closed = await closeIfAllDone(tx, id);
    } else if (order.status === "ZAKLJUCEN") {
      await tx.workOrder.update({ where: { id }, data: { status: "V_DELU" } });
      reopened = true;
    }
    return { status, closed, reopened };
  });
  res.json(result);
}

workOrdersRouter.post("/:id/day-status", requireRole("DELAVEC"), saveDayStatus);
workOrdersRouter.patch("/:id/day-status", requireRole("DELAVEC"), saveDayStatus);
