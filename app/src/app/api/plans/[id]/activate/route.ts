import { hasRecentAuth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { notifyPlanChange } from "@/lib/notify";
import { getSessionUser } from "@/lib/auth";
import { activatePlan } from "@/lib/plan-vault";
import { flagUnclearWording } from "@/lib/plan-clarity";
import { requirePlanAccess, withAuthz } from "@/lib/authz";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  return withAuthz(async () => {
    const { id } = await ctx.params;
    // Only the pupil's home school SENCo/admin, or its LA, may activate its plan.
    await requirePlanAccess(user, id, "plan");
    const body = await req.json().catch(() => ({}));
    try {
      const plan = await activatePlan({
        planId: id,
        actorId: user.id,
        actorRole: user.role,
        differsFromOriginal: Boolean(body.differsFromOriginal),
      });
      await notifyPlanChange(plan.pupilId);
      await flagUnclearWording(plan.pupilId, plan.id);
      return NextResponse.json({ plan });
    } catch (e) {
      const err = e as Error & { code?: string };
      return NextResponse.json({ error: err.code || err.message }, { status: 400 });
    }
  });
}
