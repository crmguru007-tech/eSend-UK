import { NextResponse } from "next/server";
import { heldFrom, routeAboutAdult } from "@/lib/safeguarding-extra";
import { notify } from "@/lib/notify";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { raiseConcern, escalateConcern } from "@/lib/trust";
import { AuthzError, requireConcernAccess, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { canSeeConcern, CONCERN_TYPES, mayRaise, type ConcernType } from "@/lib/concerns";
import { viewerFor } from "@/lib/sensitivity-server";
import { routeSafeguardingConcern } from "@/lib/safeguarding";
import { mayNotifyOutside } from "@/lib/safeguarding-notifications";
import type { SessionUser } from "@/lib/auth";

/** R1: an LA officer assigned to the pupil is their case officer and receives safeguarding concerns. */
async function isCaseOfficer(user: SessionUser, pupilId: string) {
  if (user.role !== "LA_USER" && user.role !== "LA_ADMIN") return false;
  return Boolean(await prisma.pupilAssignment.findFirst({ where: { pupilId, userId: user.id, active: true } }));
}

/** Concerns on a pupil that the caller may see. ?pupilId= */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "read");
    const all = await prisma.concern.findMany({ where: { pupilId: pupil.id } });
    const v = await viewerFor(user);
    const viewer = { ...user, isDsl: v.isDsl, isCareManager: v.isCareManager };
    const caseOfficer = await isCaseOfficer(user, pupil.id);
    const held = await heldFrom(user.id, pupil.id);
    const concerns = all
      .filter((c) => !held.has(`concern:${c.id}`) && canSeeConcern(viewer, c, { caseOfficer }))
      .map(({ routingJson, ...c }) => ((viewer.isDsl && c.tenantId === user.organisationId && !c.providerOrgId) || (viewer.isCareManager && c.providerOrgId === user.organisationId) ? { ...c, routingJson, handles: c.type === "SAFEGUARDING_ROUTE" } : c))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return NextResponse.json({ concerns });
  });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    if (body.escalateId) {
      // Escalation places a legal hold: home-school leaders only.
      const { concern: target } = await requireConcernAccess(user, body.escalateId, "home");
      if (target.type === "SAFEGUARDING_ROUTE" && !(await mayNotifyOutside(user, target))) throw new AuthzError("NOT_FOUND", 404);
      const c = await escalateConcern(body.escalateId, user.id, user.role);
      return NextResponse.json({ concern: c });
    }
    const pupil = await requirePupilAccess(user, body.pupilId, "read");
    await requireFamilyWrite(user, pupil.id);
    const type: ConcernType = CONCERN_TYPES.includes(body.type) ? body.type : "CONCERN";
    if (!mayRaise(user.role, type)) throw new AuthzError("FORBIDDEN", 403);
    const text = cleanText(body.body);
    if (!text) throw new AuthzError("BODY_REQUIRED", 400);
    // N9: a concern about a specific provision or outcome must name one of this child's own items.
    if (body.targetType === "ProvisionItem" || body.targetType === "Outcome") {
      const id = String(body.targetId || "");
      const item = body.targetType === "ProvisionItem" ? await prisma.provisionItem.findUnique({ where: { id } }) : await prisma.outcome.findUnique({ where: { id } });
      if (!item || item.pupilId !== pupil.id) throw new AuthzError("TARGET_NOT_FOR_PUPIL", 400);
    }
    const concern = await raiseConcern({
      pupilId: pupil.id,
      tenantId: pupil.tenantId,
      raisedById: user.id,
      type,
      body: text,
      targetType: typeof body.targetType === "string" ? body.targetType.slice(0, 50) : undefined,
      targetId: typeof body.targetId === "string" ? body.targetId.slice(0, 100) : undefined,
    });
    if (type === "SAFEGUARDING_ROUTE") {
      // 360 feedback (video 10): a concern raised in school goes to the DSL and headteacher only; nothing leaves
      // the school unless they send it. A care provider's staff raise theirs with their Registered Care Manager.
      const org = user.organisationId ? await prisma.organisation.findUnique({ where: { id: user.organisationId } }) : null;
      const providerOrgId = org?.type === "SOCIAL_CARE" && org.id !== pupil.tenantId ? org.id : null;
      const aboutHead = !providerOrgId && body.aboutAdult === true && body.aboutHeadteacher === true;
      const heads = aboutHead ? await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: "HEADTEACHER" } }) : [];
      const routing = await routeSafeguardingConcern(concern, { excludeUserIds: heads.map((h) => h.id), providerOrgId });
      // R4: an allegation about an adult: the employer's lead is told, and the DSL refers it to the LADO.
      if (body.aboutAdult === true && !providerOrgId) await routeAboutAdult({ ...concern, routingJson: routing as never }, aboutHead);
      return NextResponse.json({ concern: { id: concern.id, type, status: concern.status }, routed: { safeguardingLeads: routing.dsl.length, headteachers: routing.heads.length, careManagers: routing.careManagers.length, outsideTheSchool: 0 } });
    }
    const seniors = await prisma.user.findMany({
      where: { organisationId: pupil.tenantId, role: { in: ["SENCO", "HEADTEACHER", "DPO"] }, accessRevokedAt: null },
      select: { id: true },
    });
    await notify(seniors.map((s) => s.id).filter((id) => id !== user.id), "concern", "A concern has been raised", `/app/pupils/${pupil.id}`);
    return NextResponse.json({ concern });
  });
}

/** Acknowledge, respond to or resolve a concern (K6): senior staff at the pupil's school, or the LA for plan recommendations. */
export async function PATCH(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const { concern, pupil } = await requireConcernAccess(user, body.id, "read");
    const isLa = user.role === "LA_USER" || user.role === "LA_ADMIN";
    const safeguarding = concern.type === "SAFEGUARDING_ROUTE";
    const handler = safeguarding
      ? await mayNotifyOutside(user, concern)
      : isLa
        ? concern.type === "PLAN_CHANGE_RECOMMENDATION"
        : ["SENCO", "HEADTEACHER", "DPO"].includes(user.role) && user.organisationId === pupil.tenantId;
    if (!handler) throw new AuthzError("FORBIDDEN", 403);
    if (!["ACKNOWLEDGED", "RESPONDED", "RESOLVED"].includes(body.status)) throw new AuthzError("INVALID_STATUS", 400);
    if (concern.status === "RESOLVED") throw new AuthzError("ALREADY_RESOLVED", 409);
    const response = body.response ? cleanText(body.response) : undefined;
    if (response === null) throw new AuthzError("INVALID_RESPONSE", 400);
    const updated = await prisma.concern.update({ where: { id: concern.id }, data: { status: body.status } });
    await writeAudit({
      tenantId: concern.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: "CONCERN_STATUS",
      entityType: "Concern",
      entityId: concern.id,
      before: { status: concern.status },
      after: { status: body.status, response },
    });
    return NextResponse.json({ concern: updated });
  });
}
