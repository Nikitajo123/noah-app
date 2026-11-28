import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const hash = await bcrypt.hash("noah123", 10);

  const vodja = await prisma.user.upsert({
    where: { email: "janez@noah.si" },
    update: {},
    create: { name: "Janez Novak", email: "janez@noah.si", passwordHash: hash, role: "VODJA" },
  });
  const marko = await prisma.user.upsert({
    where: { email: "marko@noah.si" },
    update: {},
    create: { name: "Marko Kovač", email: "marko@noah.si", passwordHash: hash, role: "DELAVEC" },
  });
  const luka = await prisma.user.upsert({
    where: { email: "luka@noah.si" },
    update: {},
    create: { name: "Luka Horvat", email: "luka@noah.si", passwordHash: hash, role: "DELAVEC" },
  });

  let projects = await prisma.project.findMany();
  if (projects.length === 0) {
    for (const name of ["Hiša Novak", "Hiša Müller", "Hiša Kovač"]) {
      await prisma.project.create({ data: { name, location: "Maribor" } });
    }
    projects = await prisma.project.findMany();
  }
  const novak = projects.find((p) => p.name === "Hiša Novak")!;
  const muller = projects.find((p) => p.name === "Hiša Müller")!;
  const kovac = projects.find((p) => p.name === "Hiša Kovač")!;

  // Both vodja roles work on every gradbišče.
  await prisma.user.upsert({
    where: { email: "vodja.gradbisc@noah.si" },
    update: {},
    create: {
      name: "Petra Zupan",
      email: "vodja.gradbisc@noah.si",
      passwordHash: hash,
      role: "VODJA_GRADBISC",
    },
  });
  await prisma.user.upsert({
    where: { email: "vodja.del@noah.si" },
    update: {},
    create: { name: "Tomaž Kranjc", email: "vodja.del@noah.si", passwordHash: hash, role: "VODJA_DEL" },
  });
  // Datum dela relative to today (Ljubljana day), stored as a UTC-midnight DATE.
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Ljubljana" });
  const day = (offset: number) => {
    const d = new Date(`${today}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + offset);
    return d;
  };

  const orders = [
    {
      number: "2026-00125",
      projectId: novak.id,
      workerIds: [marko.id],
      description: "Montaža zunanjih stenskih elementov na severni strani objekta",
      plannedQty: 8,
      plannedHours: 8,
      workDate: day(0),
      materials: ["stenski elementi", "vijaki", "tesnilni material"],
    },
    {
      number: "2026-00126",
      projectId: muller.id,
      workerIds: [luka.id, marko.id],
      description: "Montaža strešne konstrukcije",
      plannedQty: 12,
      plannedHours: 10,
      workDate: day(1),
      materials: ["strešniki", "letve", "žeblji"],
    },
    {
      number: "2026-00127",
      projectId: kovac.id,
      workerIds: [luka.id],
      description: "Montaža notranjih sten v pritličju",
      plannedQty: 6,
      plannedHours: 6,
      workDate: day(-1),
      materials: ["mavčne plošče", "profili"],
    },
    {
      number: "2026-00128",
      projectId: kovac.id,
      workerIds: [marko.id],
      description: "Vgradnja oken v nadstropju",
      plannedQty: 4,
      plannedHours: 5,
      workDate: day(0),
      materials: ["okna", "montažna pena"],
    },
    {
      number: "2026-00129",
      projectId: novak.id,
      workerIds: [marko.id],
      description: "Izolacija podstrešja",
      plannedQty: 40,
      plannedHours: 8,
      workDate: day(2),
      materials: ["kamena volna", "parna zapora"],
    },
  ];

  for (const o of orders) {
    await prisma.workOrder.upsert({
      where: { number: o.number },
      // A re-seed moves the test orders to the current week again (and refreshes titles).
      update: { workDate: o.workDate, description: o.description },
      create: {
        number: o.number,
        projectId: o.projectId,
        managerId: vodja.id,
        workers: { create: o.workerIds.map((userId) => ({ userId })) },
        description: o.description,
        plannedQty: o.plannedQty,
        plannedUnit: "kos",
        plannedHours: o.plannedHours,
        dueDate: o.workDate,
        workDate: o.workDate,
        materials: { create: o.materials.map((name) => ({ name })) },
      },
    });
  }
}

main().finally(() => prisma.$disconnect());
