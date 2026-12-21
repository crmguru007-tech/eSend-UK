import { canReadStaffNote } from "@/lib/staff-notes";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { parentCanSeeApproval } from "@/lib/permissions";
import { authzErrorResponse, requirePupilAccess } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { markGapsVisible } from "@/lib/sessions-engine";
import { reasonResponsibility } from "@/lib/delivery-reasons";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await ctx.params;
  try {
    await requirePupilAccess(user, id, "full");
  } catch (e) {
    return authzErrorResponse(e);
  }

  const gaps = await markGapsVisible(id);
  const awaiting = await prisma.deliveryRecord.count({
    where: { pupilId: id, approvalStatus: "SUBMITTED" },
  });
  const delivered = await prisma.deliveryRecord.count({
    where: { pupilId: id, status: "DELIVERED" },
  });
  // F4: sessions an outside service did not provide are reported apart from school shortfalls.
  const notDelivered = await prisma.deliveryRecord.findMany({
    where: { pupilId: id, status: { in: ["MISSED", "PARTIAL", "CANCELLED"] } },
    select: { reason: true },
  });
  const byResponsibility = { SCHOOL: 0, EXTERNAL: 0, PUPIL: 0, CLOSURE: 0 };
  for (const d of notDelivered) byResponsibility[reasonResponsibility(d.reason) ?? "SCHOOL"]++;
  const actions = await prisma.actionItem.count({
    where: { pupilId: id, status: "OPEN" },
  });
  let deliveries = await prisma.deliveryRecord.findMany({
    where: { pupilId: id },
    orderBy: { occurredAt: "desc" },
    take: 20,
  });
  if (user.role === "PARENT" || user.role === "PUPIL") {
    deliveries = deliveries.filter((d) => parentCanSeeApproval(d.approvalStatus));
  }
  if (user.role === "SCHOOL_ADMIN") {
    deliveries = deliveries.map((d) => ({ ...d, note: null }));
  }
  // 360 feedback (video 3): staff notes only for their author and the SENCo.
  deliveries = deliveries.map((d) => (d.note && !canReadStaffNote(user, d) ? { ...d, note: null } : d));

  const plan = await prisma.ehcpVersion.findFirst({
    where: { pupilId: id, status: "CURRENT" },
  });

  return NextResponse.json({
    planStatus: plan?.status || null,
    planVersion: plan?.versionNumber || null,
    gaps: gaps.map((g) => ({
      id: g.id,
      provision: g.provisionItem.itemRef,
      startsAt: g.startsAt,
      status: g.status,
    })),
    kpis: {
      delivered,
      noRecord: gaps.length,
      awaitingApproval: awaiting,
      openActions: actions,
      notDeliveredBySchool: byResponsibility.SCHOOL,
      notReceivedFromExternalService: byResponsibility.EXTERNAL,
      pupilAbsentOrUnable: byResponsibility.PUPIL,
      closures: byResponsibility.CLOSURE,
    },
    deliveries,
    deliveryVsProgress:
      "Dashboard separates provision delivered from pupil progress (G3). Progress ratings require evidence.",
  });
}
