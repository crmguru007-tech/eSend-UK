import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { cleanText } from "@/lib/input";
import { notifyApprovers } from "@/lib/notify";

const VOICE_METHODS = ["SPOKEN", "WRITTEN", "SYMBOLS", "DRAWING", "SIGNED", "OTHER"];

/** The pupil's views (H3). Families see approved entries plus their own; staff see everything at the school. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "full");
    const all = await prisma.pupilVoice.findMany({ where: { pupilId: pupil.id } });
    const family = isParentPool(user.role);
    const visible = family ? all.filter((v) => v.recordedById === user.id || (v.approvalStatus === "APPROVED" && v.audience === "PARENT")) : all;
    visible.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return NextResponse.json({ entries: visible });
  });
}

/**
 * Record the pupil's views. { pupilId, body, method, helpedBy?, pupilAgrees? }. Saying who helped is required
 * unless a pupil writes for themselves. Everything except the SENCo's own entries waits for approval.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const family = isParentPool(user.role);
    const pupil = await requirePupilAccess(user, b.pupilId, family ? "read" : "record");
    await requireFamilyWrite(user, pupil.id);
    const body = cleanText(b.body, 5000);
    if (!body) throw new AuthzError("BODY_REQUIRED", 400);
    const method = VOICE_METHODS.includes(b.method) ? b.method : null;
    if (!method) throw new AuthzError("METHOD_REQUIRED", 400);
    const ownWords = user.role === "PUPIL";
    const helpedBy = cleanText(b.helpedBy, 300);
    if (!ownWords && !helpedBy) throw new AuthzError("HELPED_BY_REQUIRED", 400);
    const approved = user.role === "SENCO" && user.organisationId === pupil.tenantId;
    // N11: the child's view of progress on one outcome of their current plan.
    let outcomeId: string | null = null;
    if (b.outcomeId) {
      const o = await prisma.outcome.findUnique({ where: { id: String(b.outcomeId) } });
      if (!o || o.pupilId !== pupil.id) throw new AuthzError("OUTCOME_NOT_FOR_PUPIL", 400);
      outcomeId = o.id;
    }
    const entry = await prisma.pupilVoice.create({
      data: {
        pupilId: pupil.id,
        tenantId: pupil.tenantId,
        body,
        outcomeId,
        method,
        helpedBy: helpedBy || (ownWords ? "Own words, no help" : null),
        helperUserId: ownWords ? null : user.id,
        pupilAgrees: typeof b.pupilAgrees === "boolean" ? b.pupilAgrees : null,
        recordedById: user.id,
        recordedByRole: user.role,
        audience: "PARENT",
        approvalStatus: approved ? "APPROVED" : "SUBMITTED",
        approvedById: approved ? user.id : null,
      },
    });
    if (!approved) await notifyApprovers(pupil.tenantId, pupil.id);
    return NextResponse.json({ entry });
  });
}
