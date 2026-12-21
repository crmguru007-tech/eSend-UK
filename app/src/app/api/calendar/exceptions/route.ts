import { NextResponse } from "next/server";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { addCalendarException, inheritedExceptions, isExceptionType, LA_EXCEPTION_TYPES, OWN_TERM_DATES_SETTING, removeCalendarException } from "@/lib/calendar";

const MANAGERS = ["SCHOOL_ADMIN", "SENCO", "HEADTEACHER", "LA_ADMIN"];

/** School calendar exceptions (C4) apply to the caller's own school only. An LA admin sets the area's days (S4). */
async function manager(): Promise<SessionUser | NextResponse> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!MANAGERS.includes(user.role)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!user.organisationId) return NextResponse.json({ error: "NO_TENANT" }, { status: 400 });
  return user;
}

function day(v: unknown) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const d = new Date(v.length === 10 ? `${v}T12:00:00` : v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function GET(req: Request) {
  const user = await manager();
  if (user instanceof NextResponse) return user;
  const q = new URL(req.url).searchParams;
  const from = day(q.get("from")) ?? new Date(new Date().getFullYear() - 1, 8, 1);
  const to = day(q.get("to")) ?? new Date(new Date().getFullYear() + 1, 7, 31);
  const exceptions = await prisma.calendarException.findMany({
    where: { tenantId: user.organisationId!, date: { gte: from, lte: to } },
    orderBy: { date: "asc" },
  });
  // S4: a school also sees the days its council set, read only.
  const fromLa = user.role === "LA_ADMIN" ? [] : await inheritedExceptions(user.organisationId!, { from, to });
  const own = await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: user.organisationId!, key: OWN_TERM_DATES_SETTING } } });
  return NextResponse.json({ exceptions, fromLa, la: user.role === "LA_ADMIN", ownTermDates: own?.value === "true", canSetOwnTermDates: user.role === "HEADTEACHER" });
}

export async function POST(req: Request) {
  const user = await manager();
  if (user instanceof NextResponse) return user;
  const body = await req.json().catch(() => ({}));
  const date = day(body.date);
  if (!date) return NextResponse.json({ error: "INVALID_DATE" }, { status: 400 });
  if (!isExceptionType(body.type)) return NextResponse.json({ error: "INVALID_TYPE" }, { status: 400 });
  if (user.role === "LA_ADMIN" && !(LA_EXCEPTION_TYPES as readonly string[]).includes(body.type)) return NextResponse.json({ error: "INVALID_TYPE" }, { status: 400 });
  const label = body.label ? cleanText(body.label, 200) : undefined;
  if (label === null) return NextResponse.json({ error: "INVALID_LABEL" }, { status: 400 });
  const result = await addCalendarException({ tenantId: user.organisationId!, date, type: body.type, label, createdById: user.id });
  await writeAudit({
    tenantId: user.organisationId!,
    actorId: user.id,
    actorRole: user.role,
    action: "CALENDAR_EXCEPTION_ADDED",
    entityType: "CalendarException",
    entityId: result.exception.id,
    after: { date: result.exception.date, type: body.type, cancelledSessions: result.cancelledSessions },
  });
  return NextResponse.json(result);
}

export async function DELETE(req: Request) {
  const user = await manager();
  if (user instanceof NextResponse) return user;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID_REQUIRED" }, { status: 400 });
  const result = await removeCalendarException(user.organisationId!, id);
  if (!result) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  await writeAudit({
    tenantId: user.organisationId!,
    actorId: user.id,
    actorRole: user.role,
    action: "CALENDAR_EXCEPTION_REMOVED",
    entityType: "CalendarException",
    entityId: id,
    before: { date: result.exception.date, type: result.exception.type },
    after: { restoredSessions: result.restoredSessions },
  });
  return NextResponse.json(result);
}

/** S4: the head says the school sets its own term dates (so the council's term holidays do not apply). { ownTermDates } */
export async function PUT(req: Request) {
  const user = await manager();
  if (user instanceof NextResponse) return user;
  if (user.role !== "HEADTEACHER") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  if (typeof b.ownTermDates !== "boolean") return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  const where = { organisationId_key: { organisationId: user.organisationId!, key: OWN_TERM_DATES_SETTING } };
  if (b.ownTermDates) await prisma.orgSetting.upsert({ where, create: { organisationId: user.organisationId!, key: OWN_TERM_DATES_SETTING, value: "true", updatedById: user.id }, update: { value: "true", updatedById: user.id } });
  else await prisma.orgSetting.deleteMany({ where: { organisationId: user.organisationId!, key: OWN_TERM_DATES_SETTING } });
  await writeAudit({ tenantId: user.organisationId!, actorId: user.id, actorRole: user.role, action: "OWN_TERM_DATES_SET", entityType: "Organisation", entityId: user.organisationId!, after: { ownTermDates: b.ownTermDates } });
  return NextResponse.json({ ownTermDates: b.ownTermDates });
}
