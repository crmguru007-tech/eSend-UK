import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireOutcomeAccess, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { STEP_STATUSES } from "@/lib/outcome-progress";

/**
 * N10: steps towards an outcome, agreed with the family and the child. SENCo or head of the home school.
 * { wording, targetDate?, agreedWithFamily?, agreedWithChild? } creates; with stepId it updates (status too).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SENCO" && user.role !== "HEADTEACHER") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const { id } = await ctx.params;
    const { outcome, pupil } = await requireOutcomeAccess(user, id, "home");
    const b = await req.json().catch(() => ({}));
    const target = b.targetDate ? new Date(String(b.targetDate)) : null;
    if (target && Number.isNaN(target.getTime())) throw new AuthzError("INVALID_DATE", 400);
    if (b.status !== undefined && !(STEP_STATUSES as readonly string[]).includes(String(b.status))) throw new AuthzError("INVALID_STATUS", 400);
    if (b.stepId) {
      const step = await prisma.outcomeStep.findUnique({ where: { id: String(b.stepId) } });
      if (!step || step.outcomeId !== outcome.id) throw new AuthzError("NOT_FOUND", 404);
      const wording = b.wording !== undefined ? cleanText(b.wording, 1000) : step.wording;
      if (!wording) throw new AuthzError("WORDING_REQUIRED", 400);
      const updated = await prisma.outcomeStep.update({
        where: { id: step.id },
        data: {
          wording,
          ...(b.targetDate !== undefined ? { targetDate: target } : {}),
          ...(b.status !== undefined ? { status: String(b.status) } : {}),
          ...(typeof b.agreedWithFamily === "boolean" ? { agreedWithFamily: b.agreedWithFamily } : {}),
          ...(typeof b.agreedWithChild === "boolean" ? { agreedWithChild: b.agreedWithChild } : {}),
        },
      });
      await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "OUTCOME_STEP_UPDATED", entityType: "OutcomeStep", entityId: step.id, before: { status: step.status }, after: { status: updated.status } });
      return NextResponse.json({ step: updated });
    }
    const wording = cleanText(b.wording, 1000);
    if (!wording) throw new AuthzError("WORDING_REQUIRED", 400);
    const n = await prisma.outcomeStep.count({ where: { outcomeId: outcome.id } });
    if (n >= 20) throw new AuthzError("TOO_MANY_STEPS", 400);
    const step = await prisma.outcomeStep.create({
      data: { outcomeId: outcome.id, pupilId: pupil.id, tenantId: pupil.tenantId, wording, targetDate: target, agreedWithFamily: b.agreedWithFamily === true, agreedWithChild: b.agreedWithChild === true, position: n, createdById: user.id },
    });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "OUTCOME_STEP_ADDED", entityType: "OutcomeStep", entityId: step.id });
    return NextResponse.json({ step });
  });
}
