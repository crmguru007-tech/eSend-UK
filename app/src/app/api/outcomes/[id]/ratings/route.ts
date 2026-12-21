import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireOutcomeAccess, withAuthz } from "@/lib/authz";
import { isRating, MAX_EVIDENCE } from "@/lib/ratings";
import { writeAudit } from "@/lib/audit";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const { id } = await ctx.params;
    const { outcome, pupil } = await requireOutcomeAccess(user, id, "record");
    const body = await req.json().catch(() => ({}));
    if (!isRating(body.rating)) return NextResponse.json({ error: "INVALID_RATING" }, { status: 400 });
    const evidence = typeof body.evidenceRef === "string" ? body.evidenceRef.trim() : "";
    if (!evidence) return NextResponse.json({ error: "EVIDENCE_REQUIRED" }, { status: 400 });
    if (evidence.length > MAX_EVIDENCE) return NextResponse.json({ error: "EVIDENCE_TOO_LONG" }, { status: 400 });
    // N10: a rating may cite one of this outcome's steps.
    let stepId: string | null = null;
    if (body.stepId) {
      const step = await prisma.outcomeStep.findUnique({ where: { id: String(body.stepId) } });
      if (!step || step.outcomeId !== outcome.id) return NextResponse.json({ error: "STEP_NOT_FOR_OUTCOME" }, { status: 400 });
      stepId = step.id;
    }
    // Only the home school's SENCo self-approves.
    const selfApprove = user.role === "SENCO" && user.organisationId === pupil.tenantId;
    const rating = await prisma.outcomeRating.create({
      data: {
        outcomeId: outcome.id,
        rating: body.rating,
        evidenceRef: evidence,
        stepId,
        proposedById: user.id,
        status: selfApprove ? "APPROVED" : "SUBMITTED",
        approvedById: selfApprove ? user.id : null,
      },
    });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "RATING_CREATED", entityType: "rating", entityId: rating.id, after: { outcomeId: outcome.id, rating: rating.rating, status: rating.status } });
    return NextResponse.json({ rating });
  });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SENCO") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const { id } = await ctx.params;
    const { outcome } = await requireOutcomeAccess(user, id, "home");
    const body = await req.json().catch(() => ({}));
    const existing = await prisma.outcomeRating.findUnique({ where: { id: String(body.ratingId || "") } });
    if (!existing || existing.outcomeId !== outcome.id) throw new AuthzError("NOT_FOUND", 404);
    const rating = await prisma.outcomeRating.update({
      where: { id: existing.id },
      data: { status: "APPROVED", approvedById: user.id },
    });
    return NextResponse.json({ rating });
  });
}
