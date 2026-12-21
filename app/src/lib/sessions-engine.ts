import { inheritedExceptions } from "./calendar";
import { addDays, setHours, setMinutes, startOfDay, isBefore, isAfter } from "date-fns";
import { prisma } from "./db";

type Schedule = {
  daysOfWeek: number[]; // 1=Mon .. 5=Fri
  startHour: number;
  startMinute: number;
  durationMinutes: number;
};

export async function regenerateExpectedSessions(params: {
  provisionItemId: string;
  from: Date;
  to: Date;
}) {
  const item = await prisma.provisionItem.findUniqueOrThrow({
    where: { id: params.provisionItemId },
  });
  if (item.recordingFrequency === "as_needed" || !item.scheduleJson) {
    return { created: 0 };
  }
  const schedule = item.scheduleJson as Schedule;
  const effective = item.scheduleEffective || params.from;

  const exceptions = await prisma.calendarException.findMany({
    where: {
      tenantId: item.tenantId,
      date: { gte: params.from, lte: params.to },
    },
  });
  // S4: the LA's bank holidays and term holidays apply too.
  const inherited = await inheritedExceptions(item.tenantId, { from: params.from, to: params.to });
  const exceptionDates = new Set(
    [...exceptions, ...inherited].map((e) => startOfDay(e.date).toISOString())
  );

  // Do not rewrite past logged sessions — only create future/missing expected rows
  let cursor = startOfDay(params.from < effective ? effective : params.from);
  const end = startOfDay(params.to);
  let created = 0;

  while (!isAfter(cursor, end)) {
    const dow = cursor.getDay() === 0 ? 7 : cursor.getDay();
    if (schedule.daysOfWeek.includes(dow)) {
      const startsAt = setMinutes(setHours(cursor, schedule.startHour), schedule.startMinute);
      if (!isBefore(startsAt, effective)) {
        const endsAt = new Date(startsAt.getTime() + schedule.durationMinutes * 60_000);
        const key = startOfDay(startsAt).toISOString();
        const isException = exceptionDates.has(key);
        const existing = await prisma.expectedSession.findFirst({
          where: { provisionItemId: item.id, startsAt },
        });
        if (!existing) {
          await prisma.expectedSession.create({
            data: {
              pupilId: item.pupilId,
              provisionItemId: item.id,
              tenantId: item.tenantId,
              startsAt,
              endsAt,
              planVersionId: item.planVersionId,
              status: isException ? "CANCELLED" : "NO_RECORD",
              exceptionLabel: isException
                ? exceptions.find((e) => startOfDay(e.date).toISOString() === key)?.type
                : null,
            },
          });
          created++;
        }
      }
    }
    cursor = addDays(cursor, 1);
  }
  return { created };
}

export async function markGapsVisible(pupilId: string) {
  // Expected sessions with NO_RECORD past end time remain NO_RECORD — visibility by query
  return prisma.expectedSession.findMany({
    where: {
      pupilId,
      status: "NO_RECORD",
      endsAt: { lt: new Date() },
      exceptionLabel: null,
    },
    include: { provisionItem: true },
    orderBy: { startsAt: "desc" },
  });
}
