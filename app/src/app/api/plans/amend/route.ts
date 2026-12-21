import { hasRecentAuth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { notifyPlanChange } from "@/lib/notify";
import { getSessionUser } from "@/lib/auth";
import { councilFor } from "@/lib/council";
import { PlanChangeError } from "@/lib/plan-changes";
import { AuthzError, mayAmendPlans, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";

/** Issue an LA amendment straight away as a new plan version (J1, J2). Drafts go through /api/plans/drafts. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  if (!(await mayAmendPlans(user))) return NextResponse.json({ error: "PLAN_AMEND_FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    // LA users may only amend plans for pupils at schools in their own area.
    const pupil = await requirePupilAccess(user, body.pupilId, "plan");
    try {
      const council = await councilFor(pupil.id);
      const result = await council.issueAmendment({
        pupilId: pupil.id,
        actorId: user.id,
        actorRole: user.role,
        organisationName: cleanText(body.organisationName, 200) || undefined,
        reason: cleanText(body.reason, 2000) ?? "",
        effectiveDate: new Date(body.effectiveDate),
        authorityRef: cleanText(body.authorityRef, 200) || undefined,
        changes: body.changes,
      }, pupil.tenantId);
      await notifyPlanChange(pupil.id);
      return NextResponse.json({ result });
    } catch (e) {
      if (e instanceof AuthzError) throw e;
      const err = e as Error & { code?: string };
      const code = err instanceof PlanChangeError ? err.code : err.code || err.message;
      return NextResponse.json({ error: code }, { status: code === "PLAN_AMEND_FORBIDDEN" ? 403 : 400 });
    }
  });
}
