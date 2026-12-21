import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { cleanAnswers, type QuestionnaireVersion } from "@/lib/review-questionnaire";

const LEADS = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"];

/** O4: questionnaires for a pupil's reviews (?pupilId=). School review leads see all; others see their own. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "read");
    const all = await prisma.reviewQuestionnaire.findMany({ where: { pupilId: pupil.id } });
    const lead = LEADS.includes(user.role) && user.organisationId === pupil.tenantId;
    return NextResponse.json({ questionnaires: lead ? all : all.filter((q) => q.respondentUserId === user.id), lead });
  });
}

/**
 * Return a questionnaire: { id, answers, helpedBy?, childAgrees? }. The person it was sent to answers it;
 * a child version with no account is completed by a school review lead with the child, saying who helped.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const q = await prisma.reviewQuestionnaire.findUnique({ where: { id: String(b.id || "") } });
    if (!q) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, q.pupilId, "read");
    const own = q.respondentUserId === user.id;
    const onBehalf = !q.respondentUserId && LEADS.includes(user.role) && user.organisationId === pupil.tenantId;
    if (!own && !onBehalf) throw new AuthzError("NOT_FOUND", 404);
    if (isParentPool(user.role)) await requireFamilyWrite(user, pupil.id);
    const pack = await prisma.reviewPack.findUniqueOrThrow({ where: { id: q.reviewPackId } });
    if (pack.status === "FROZEN") throw new AuthzError("PACK_FROZEN", 409);
    const { answers, errors } = cleanAnswers(q.version as QuestionnaireVersion, b.answers);
    if (errors.length) return NextResponse.json({ error: "INCOMPLETE", details: errors }, { status: 400 });
    const helpedBy = onBehalf ? cleanText(b.helpedBy, 200) : cleanText(b.helpedBy, 200) || null;
    if (onBehalf && !helpedBy) throw new AuthzError("HELPED_BY_REQUIRED", 400);
    const updated = await prisma.reviewQuestionnaire.update({
      where: { id: q.id },
      data: { answersJson: answers, status: "RETURNED", returnedAt: new Date(), submittedById: user.id, helpedBy, childAgrees: typeof b.childAgrees === "boolean" ? b.childAgrees : null },
    });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_QUESTIONNAIRE_RETURNED", entityType: "ReviewQuestionnaire", entityId: q.id, after: { version: q.version, onBehalf } });
    return NextResponse.json({ questionnaire: updated });
  });
}
