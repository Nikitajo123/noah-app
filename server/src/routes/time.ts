import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { requireAuth, requireRole } from "../auth";
import { isAssigned } from "../access";
import { closeIfAllDone } from "../dayStatus";

export const timeRouter = Router();
timeRouter.use(requireAuth, requireRole("DELAVEC"));

const startSchema = z.object({
  id: z.string().uuid().optional(),
  workOrderId: z.string().uuid(),
  at: z.coerce.date().optional(),
});

// The phone may send its own time (for later offline sync). Accept it only within sane limits,
// the same ones a manager correction must meet.
const CLOCK_SKEW_MS = 5 * 60_000;
const MAX_ENTRY_MS = 24 * 3600_000;

function hoursBetween(start: Date, end: Date) {
  return Math.round(((end.getTime() - start.getTime()) / 3600000) * 100) / 100;
}

timeRouter.post("/start", async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Napačni podatki" });
  const { id, workOrderId, at } = parsed.data;
  const userId = req.user!.id;

  if (id) {
    const existing = await prisma.timeEntry.findUnique({ where: { id } });
    if (existing && existing.userId === userId) return res.json(existing);
  }

  const order = await prisma.workOrder.findUnique({ where: { id: workOrderId } });
  if (!order || !(await isAssigned(workOrderId, userId))) {
    return res.status(404).json({ error: "Naloga ni" });
  }
    if (order.status !== "V_DELU" && order.status !== "PROBLEM") {
    return res.status(400).json({ error: "Najprej začni delovni nalog" });
  }
  const open = await prisma.timeEntry.findFirst({ where: { userId, endedAt: null } });
  if (open) return res.status(409).json({ error: "Delo že poteka" });

  const startedAt = at ?? new Date();
  if (startedAt.getTime() > Date.now() + CLOCK_SKEW_MS) {
    return res.status(400).json({ error: "Začetek ne sme biti v prihodnosti. Preveri uro na telefonu." });
  }
  if (startedAt.getTime() < Date.now() - MAX_ENTRY_MS) {
    return res.status(400).json({ error: "Začetek ne sme biti starejši od 24 ur" });
  }
  const overlap = await prisma.timeEntry.findFirst({ where: { userId, endedAt: { gt: startedAt } } });
  if (overlap) {
    return res.status(400).json({ error: "Začetek se prekriva z že zabeleženim delom" });
  }

  try {
    const entry = await prisma.timeEntry.create({
      data: { ...(id ? { id } : {}), userId, workOrderId, startedAt },
    });
    res.status(201).json(entry);
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return res.status(409).json({ error: "Delo že poteka" });
    }
    throw e;
  }
});

const endSchema = z.object({ at: z.coerce.date().optional() });

timeRouter.post("/end", async (req, res) => {
  const parsed = endSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Napačni podatki" });
  const open = await prisma.timeEntry.findFirst({
    where: { userId: req.user!.id, endedAt: null },
  });
  if (!open) return res.status(400).json({ error: "Ni odprtega dela" });

  const endedAt = parsed.data.at ?? new Date();
  if (endedAt.getTime() <= open.startedAt.getTime()) {
    return res.status(400).json({ error: "Konec mora biti po začetku" });
  }
  if (endedAt.getTime() > Date.now() + CLOCK_SKEW_MS) {
    return res.status(400).json({ error: "Konec ne sme biti v prihodnosti. Preveri uro na telefonu." });
  }
  // A backdated end may cover at most 24 h. Ending "now" is always allowed, so a forgotten
  // clock can still be stopped (the manager then corrects the time).
  const backdated = endedAt.getTime() < Date.now() - CLOCK_SKEW_MS;
  if (backdated && endedAt.getTime() - open.startedAt.getTime() > MAX_ENTRY_MS) {
    return res.status(400).json({ error: "Delo ne sme trajati več kot 24 ur. Vodja lahko popravi čas." });
  }
  const updated = await prisma.timeEntry.update({
    where: { id: open.id },
    data: { endedAt },
  });
  // This worker may have been the last one holding the order open after everyone said DA.
  await closeIfAllDone(prisma, updated.workOrderId);
  res.json({ ...updated, hours: hoursBetween(updated.startedAt, endedAt) });
});

timeRouter.get("/active", async (req, res) => {
  const entry = await prisma.timeEntry.findFirst({
    where: { userId: req.user!.id, endedAt: null },
    include: { workOrder: { select: { id: true, number: true, project: true } } },
  });
  res.json(entry);
});