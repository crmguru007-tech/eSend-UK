import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { RISK_TEXT, checkProvision, clarificationText } from "@/lib/section-f-check";

/**
 * N2: an advisory check of Section F for each item of the plan in force: does it say who delivers it,
 * how often and for how long, and does it avoid vague words such as "access to" or "as needed"?
 * SEND Code of Practice 2015, paragraph 9.69: provision must be detailed, specific and normally quantified.
 * Advisory only: the plan is never changed here. School leads can send any item to the council as a
 * plan-change recommendation.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    // 360 feedback (video 2): the social care provider working with the child sees the check of Section H.
    const social = user.role === "SOCIAL_WORKER";
    const pupil = await requirePupilAccess(user, id, social ? "read" : "full");
    const lead = ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId;
    const la = ["LA_USER", "LA_ADMIN"].includes(user.role);
    if (!lead && !la && !social) throw new AuthzError("FORBIDDEN", 403);
    const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
    if (!plan) return NextResponse.json({ items: [], canRecommend: false });
    const items = await prisma.provisionItem.findMany({ where: { pupilId: pupil.id, planVersionId: plan.id } });
    const byId = new Map(items.map((p) => [p.itemRef, p.id]));
    const checks = checkProvision(
      items.sort((a, b) => a.itemRef.localeCompare(b.itemRef, "en-GB", { numeric: true })),
      social ? ["H"] : ["F", "H"]
    ).map((c) => ({ id: byId.get(c.itemRef)!, ...c, clarification: c.ok ? null : clarificationText(c) }));
    return NextResponse.json({ items: checks, flagged: checks.filter((c) => !c.ok).length, canRecommend: lead || social, risks: RISK_TEXT });
  });
}
