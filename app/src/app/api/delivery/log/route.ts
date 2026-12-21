import { NextResponse } from "next/server";
import { notifyApprovers } from "@/lib/notify";
import type { Audience, DeliveryStatus } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { logDelivery } from "@/lib/delivery";
import { prisma } from "@/lib/db";
import { AuthzError, PROFESSIONAL_ROLES, requirePupilAccess, withAuthz } from "@/lib/authz";
import { coveredUserIds } from "@/lib/staff";
import { delegatorsOf } from "@/lib/multi-agency";

const STATUSES: DeliveryStatus[] = ["DELIVERED", "PARTIAL", "MISSED", "CANCELLED", "ALTERED"];
const AUDIENCES: Audience[] = ["STAFF", "SENCO_ONLY", "PARENT", "LA", "HEALTH", "SOCIAL_CARE", "CUSTOM"];

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, body.pupilId, "record");

    // The provision (and session) must belong to this pupil; the plan version comes from the provision.
    const provision = await prisma.provisionItem.findUnique({ where: { id: String(body.provisionItemId || "") } });
    if (!provision || provision.pupilId !== pupil.id) throw new AuthzError("PROVISION_NOT_FOR_PUPIL", 400);
    // D6: an outside service records only the provision it was made responsible for.
    // U11: someone acting for the assignee records it on their behalf, and both names are kept.
    const actingFor = provision.assigneeUserId && provision.assigneeUserId !== user.id && (await delegatorsOf(user.id)).includes(provision.assigneeUserId) ? provision.assigneeUserId : null;
    if (
      PROFESSIONAL_ROLES.includes(user.role) &&
      provision.assigneeUserId !== user.id &&
      !actingFor &&
      !(await coveredUserIds(user.id)).includes(provision.assigneeUserId ?? "")
    ) {
      throw new AuthzError("NOT_YOUR_SERVICE", 403);
    }
    let expectedSessionId: string | undefined;
    if (body.expectedSessionId) {
      const session = await prisma.expectedSession.findUnique({ where: { id: String(body.expectedSessionId) } });
      if (!session || session.provisionItemId !== provision.id) throw new AuthzError("SESSION_NOT_FOR_PROVISION", 400);
      expectedSessionId = session.id;
    }
    if (!STATUSES.includes(body.status)) throw new AuthzError("INVALID_STATUS", 400);
    // N6: a make-up session links to one missed session of the same provision, not already made up.
    let makesUpSessionId: string | undefined;
    if (body.makesUpSessionId) {
      if (expectedSessionId || body.status !== "DELIVERED") throw new AuthzError("MAKE_UP_MUST_BE_EXTRA_AND_DELIVERED", 400);
      const missed = await prisma.expectedSession.findUnique({ where: { id: String(body.makesUpSessionId) } });
      if (!missed || missed.provisionItemId !== provision.id || missed.startsAt > new Date()) throw new AuthzError("NOT_A_MISSED_SESSION", 400);
      const rec = await prisma.deliveryRecord.findFirst({ where: { expectedSessionId: missed.id } });
      if (rec && (rec.status === "DELIVERED" || rec.status === "ALTERED")) throw new AuthzError("NOT_A_MISSED_SESSION", 400);
      if (await prisma.deliveryRecord.findFirst({ where: { makesUpSessionId: missed.id } })) throw new AuthzError("ALREADY_MADE_UP", 409);
      makesUpSessionId = missed.id;
    }
    // N5: minutes and group size default from the schedule and can be changed.
    const schedule = (provision.scheduleJson ?? {}) as { durationMinutes?: number; groupSize?: number };
    const minutes = Number.isFinite(body.durationMinutes) ? Number(body.durationMinutes) : schedule.durationMinutes;
    const groupSize = Number.isInteger(body.groupSize) && body.groupSize > 0 && body.groupSize <= 60 ? Number(body.groupSize) : schedule.groupSize;

    try {
      const record = await logDelivery({
        expectedSessionId,
        provisionItemId: provision.id,
        pupilId: pupil.id,
        tenantId: pupil.tenantId,
        planVersionId: provision.planVersionId,
        authorId: user.id,
        authorRole: user.role,
        status: body.status,
        reason: typeof body.reason === "string" ? body.reason : undefined,
        note: typeof body.note === "string" ? body.note : undefined,
        occurredAt: new Date(body.occurredAt || Date.now()),
        durationMinutes: minutes,
        groupSize,
        makesUpSessionId,
        onBehalfOfUserId: actingFor ?? undefined,
        audience: AUDIENCES.includes(body.audience) ? body.audience : undefined,
        autoPublishSimple: body.autoPublishSimple === false ? false : undefined,
        sensitivity: body.sensitivity,
      });
      if (record.approvalStatus === "SUBMITTED") await notifyApprovers(pupil.tenantId, pupil.id);
      return NextResponse.json({ record });
    } catch (e) {
      const err = e as Error & { code?: string };
      return NextResponse.json({ error: err.code || err.message }, { status: 400 });
    }
  });
}
