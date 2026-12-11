import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { regenerateExpectedSessions } from "@/lib/sessions-engine";
import { addWeeks, startOfDay } from "date-fns";
import { z } from "zod";
import { AuthzError, requireAssignee, requireProvisionAccess, withAuthz } from "@/lib/authz";
import { HORIZON_WEEKS, retireFutureSessions } from "@/lib/provision-setup";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";

const scheduleSchema = z.object({
  daysOfWeek: z.array(z.number().int().min(1).max(5)).min(1).max(5),
  startHour: z.number().int().min(6).max(19),
  startMinute: z.number().int().min(0).max(59),
  durationMinutes: z.number().int().min(5).max(480),
});

/**
 * Turn plan frequency into a timetable and name who delivers it (C1, C2). Changing an existing
 * timetable needs a reason and an effective date; sessions before that date are never rewritten.
 * Body: { scheduleJson?, assigneeUserId?, recordingFrequency?, effectiveDate?, reason? }.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SENCO") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const { id } = await ctx.params;
    const { pupil, provision } = await requireProvisionAccess(user, id, "home");
    const body = await req.json().catch(() => ({}));
    const asNeeded = body.recordingFrequency === "as_needed";
    let scheduleJson: z.infer<typeof scheduleSchema> | null = null;
    if (!asNeeded) {
      const parsed = scheduleSchema.safeParse(body.scheduleJson);
      if (!parsed.success) throw new AuthzError("INVALID_SCHEDULE", 400);
      scheduleJson = { ...parsed.data, daysOfWeek: [...new Set(parsed.data.daysOfWeek)].sort() };
    }
    const assigneeUserId = body.assigneeUserId ? String(body.assigneeUserId) : null;
    if (assigneeUserId) await requireAssignee(assigneeUserId, pupil);

    const changing = Boolean(provision.scheduleJson) && JSON.stringify(provision.scheduleJson) !== JSON.stringify(scheduleJson);
    const reason = cleanText(body.reason, 500);
    if (changing && !reason) throw new AuthzError("REASON_REQUIRED", 400);
    const today = startOfDay(new Date());
    let effective = body.effectiveDate ? new Date(body.effectiveDate) : today;
    if (Number.isNaN(effective.getTime())) throw new AuthzError("INVALID_DATE", 400);
    if (effective < today) effective = today; // past sessions are never rewritten

    const item = await prisma.provisionItem.update({
      where: { id },
      data: {
        assigneeUserId,
        // N7: a new or confirmed assignee clears the staffing flag.
        ...(assigneeUserId ? { staffingFlagAt: null, staffingFlagReason: null } : {}),
        oversightUserId: user.id,
        scheduleJson: scheduleJson ?? undefined,
        scheduleEffective: effective,
        recordingFrequency: asNeeded ? "as_needed" : "per_session",
      },
    });
    const retired = changing || asNeeded ? await retireFutureSessions([id], effective) : 0;
    const gen = scheduleJson
      ? await regenerateExpectedSessions({ provisionItemId: id, from: effective, to: addWeeks(today, HORIZON_WEEKS) })
      : { created: 0 };
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: changing ? "SCHEDULE_CHANGED" : "SCHEDULE_SET",
      entityType: "ProvisionItem",
      entityId: id,
      before: { scheduleJson: provision.scheduleJson, assigneeUserId: provision.assigneeUserId },
      after: { scheduleJson, assigneeUserId, effective, reason, retired, created: gen.created },
    });
    return NextResponse.json({ item, expectedSessionsCreated: gen.created, expectedSessionsRetired: retired });
  });
}
