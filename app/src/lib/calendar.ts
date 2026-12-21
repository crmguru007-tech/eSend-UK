import { addDays, startOfDay } from "date-fns";
import { prisma } from "./db";

export const EXCEPTION_TYPES = ["INSET", "BANK_HOLIDAY", "SCHOOL_CLOSURE", "TRIP", "EXAMS", "OTHER", "TERM_HOLIDAY", "LA_CLOSURE"] as const;
/** S4: what an LA admin sets for the whole area. Bank holidays and LA closures move working-day deadlines; term holidays are school holidays. */
export const LA_EXCEPTION_TYPES = ["BANK_HOLIDAY", "TERM_HOLIDAY", "LA_CLOSURE"] as const;
/** A school that sets its own term dates (an academy, for example) does not take the LA's term holidays. */
export const OWN_TERM_DATES_SETTING = "ownTermDates";

/** S4: the LA's days that apply to this school: bank holidays always, term holidays unless it sets its own. */
export async function inheritedExceptions(schoolId: string, range?: { from: Date; to: Date }) {
  const school = await prisma.organisation.findUnique({ where: { id: schoolId } });
  if (!school?.laId) return [];
  const own = await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: schoolId, key: OWN_TERM_DATES_SETTING } } });
  const rows = await prisma.calendarException.findMany({ where: { tenantId: school.laId, ...(range ? { date: { gte: range.from, lte: range.to } } : {}) } });
  return rows.filter((r) => r.type === "BANK_HOLIDAY" || (r.type === "TERM_HOLIDAY" && own?.value !== "true"));
}
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];

export function isExceptionType(v: unknown): v is ExceptionType {
  return typeof v === "string" && (EXCEPTION_TYPES as readonly string[]).includes(v);
}

/** Sessions on this school day that nobody has logged yet. */
async function unloggedOn(tenantId: string, day: Date, status: "NO_RECORD" | "CANCELLED") {
  const sessions = await prisma.expectedSession.findMany({
    where: { tenantId, status, startsAt: { gte: day, lt: addDays(day, 1) } },
  });
  if (!sessions.length) return sessions;
  const logged = await prisma.deliveryRecord.findMany({
    where: { expectedSessionId: { in: sessions.map((s) => s.id) } },
    select: { expectedSessionId: true },
  });
  const done = new Set(logged.map((d) => d.expectedSessionId));
  return sessions.filter((s) => !done.has(s.id));
}

/**
 * Record an INSET day, trip or closure (C4). Sessions already generated for that day that
 * nobody logged become CANCELLED, so they no longer show as gaps; logged sessions are left alone.
 */
export async function addCalendarException(p: { tenantId: string; date: Date; type: ExceptionType; label?: string; createdById: string }) {
  const day = startOfDay(p.date);
  const exception = await prisma.calendarException.upsert({
    where: { tenantId_date_type: { tenantId: p.tenantId, date: day, type: p.type } },
    create: { tenantId: p.tenantId, date: day, type: p.type, label: p.label, createdById: p.createdById },
    update: { label: p.label },
  });
  // S4: an LA-wide day cancels unlogged sessions at every school in the area that takes it.
  const schools = (await prisma.organisation.findMany({ where: { laId: p.tenantId } })).map((s) => s.id);
  const own = p.type === "TERM_HOLIDAY" && schools.length ? await prisma.orgSetting.findMany({ where: { organisationId: { in: schools }, key: OWN_TERM_DATES_SETTING, value: "true" } }) : [];
  const affected = p.type === "LA_CLOSURE" ? [] : schools.filter((id) => !own.some((o) => o.organisationId === id));
  const sessions = (await Promise.all([p.tenantId, ...affected].map((t) => unloggedOn(t, day, "NO_RECORD")))).flat();
  if (sessions.length) {
    await prisma.expectedSession.updateMany({
      where: { id: { in: sessions.map((s) => s.id) }, status: "NO_RECORD" },
      data: { status: "CANCELLED", exceptionLabel: p.type },
    });
  }
  return { exception, cancelledSessions: sessions.length };
}

/** Remove an exception; sessions it cancelled (and nobody logged) become expected again. */
export async function removeCalendarException(tenantId: string, id: string) {
  const ex = await prisma.calendarException.findUnique({ where: { id } });
  if (!ex || ex.tenantId !== tenantId) return null;
  await prisma.calendarException.delete({ where: { id } });
  const schools = (await prisma.organisation.findMany({ where: { laId: tenantId } })).map((s) => s.id);
  const sessions = [];
  for (const t of [tenantId, ...schools]) {
    const others = await prisma.calendarException.findMany({ where: { tenantId: t, date: ex.date } });
    if (others.length) continue;
    sessions.push(...(await unloggedOn(t, startOfDay(ex.date), "CANCELLED")).filter((s) => s.exceptionLabel === ex.type));
  }
  if (sessions.length) {
    await prisma.expectedSession.updateMany({
      where: { id: { in: sessions.map((s) => s.id) } },
      data: { status: "NO_RECORD", exceptionLabel: null },
    });
  }
  return { exception: ex, restoredSessions: sessions.length };
}
