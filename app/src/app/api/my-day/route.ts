import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { blockedPupilIds } from "@/lib/authz";
import { coveredUserIds } from "@/lib/staff";
import { startOfDay, endOfDay } from "date-fns";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!["SENCO", "TA", "TEACHER", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(user.role)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const from = startOfDay(new Date());
  const to = endOfDay(new Date());
  // 360 feedback (video 1): plus any session this person picked to support today, whoever it was planned with.
  const picked = await prisma.supportClaim.findMany({ where: { userId: user.id, createdAt: { gte: from } }, select: { expectedSessionId: true } });
  const sessions = await prisma.expectedSession.findMany({
    where: {
      startsAt: { gte: from, lte: to },
      OR: [
        // Own provision, plus anyone this person is covering for today (C8).
        { provisionItem: { assigneeUserId: { in: [user.id, ...(await coveredUserIds(user.id))] } } },
        { id: { in: picked.map((p) => p.expectedSessionId) } },
      ],
      pupilId: { notIn: await blockedPupilIds(user.id) },
    },
    include: { provisionItem: true, pupil: true, deliveryRecord: true },
    orderBy: { startsAt: "asc" },
  });
  return NextResponse.json({
    sessions: sessions.map((s) => ({
      id: s.id,
      pupilId: s.pupilId,
      pupilName: s.pupil.preferredName || s.pupil.legalName,
      pupilLegalName: s.pupil.legalName,
      yearGroup: s.pupil.yearGroup,
      tutorGroup: s.pupil.tutorGroup,
      provisionRef: s.provisionItem.itemRef,
      provisionId: s.provisionItemId,
      planVersionId: s.planVersionId,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      status: s.status,
      logged: Boolean(s.deliveryRecord),
      unrecorded: s.status === "NO_RECORD" && !s.deliveryRecord,
      picked: picked.some((p) => p.expectedSessionId === s.id),
    })),
  });
}
