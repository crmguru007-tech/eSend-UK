import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import { notify } from "./notify";
import type { SessionUser } from "./auth";
import { AuthzError, PROFESSIONAL_ROLES } from "./authz";
import { areaOf } from "./accountability";

/**
 * Epic U, part 2. U5 and U6: the designated medical or clinical officer (DMO/DCO) and the designated social
 * care officer (DSCO) for a council area (SEND Code of Practice 3.46 to 3.52). U11: delegation within a service.
 */

export const OVERSIGHT_AREAS = { HEALTH: "Designated medical or clinical officer (health)", SOCIAL_CARE: "Designated social care officer" } as const;
export type OversightArea = keyof typeof OVERSIGHT_AREAS;
const ADVICE_FOR: Record<OversightArea, string[]> = { HEALTH: ["HEALTH"], SOCIAL_CARE: ["SOCIAL_CARE"] };
const OFFICER_ROLES: Role[] = ["LA_USER", "LA_ADMIN", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER"];

/** The LA admin names (or removes) an area's DMO/DCO or DSCO. */
export async function setOversight(admin: SessionUser, userId: string, area: OversightArea | null) {
  if (admin.role !== "LA_ADMIN" || !admin.organisationId) throw new AuthzError("FORBIDDEN", 403);
  if (area && !(area in OVERSIGHT_AREAS)) throw new AuthzError("INVALID_AREA", 400);
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target || !OFFICER_ROLES.includes(target.role) || target.accessRevokedAt) throw new AuthzError("NOT_FOUND", 404);
  // Council staff must be this council's; health and social care staff may be employed elsewhere (an ICB, a trust).
  if (["LA_USER", "LA_ADMIN"].includes(target.role) && target.organisationId !== admin.organisationId) throw new AuthzError("NOT_FOUND", 404);
  if (!area && target.oversightLaId !== admin.organisationId) throw new AuthzError("NOT_FOUND", 404);
  await prisma.user.update({ where: { id: target.id }, data: { oversightArea: area, oversightLaId: area ? admin.organisationId : null } });
  await writeAudit({ tenantId: admin.organisationId, actorId: admin.id, actorRole: admin.role, action: area ? "OVERSIGHT_OFFICER_NAMED" : "OVERSIGHT_OFFICER_REMOVED", entityType: "User", entityId: target.id, after: { area } });
}

export async function oversightOfficers(admin: SessionUser) {
  if (admin.role !== "LA_ADMIN" || !admin.organisationId) throw new AuthzError("FORBIDDEN", 403);
  const named = await prisma.user.findMany({ where: { oversightLaId: admin.organisationId } });
  const candidates = await prisma.user.findMany({ where: { role: { in: OFFICER_ROLES }, accessRevokedAt: null, OR: [{ organisationId: admin.organisationId }, { role: { in: ["HEALTH_PROFESSIONAL", "SOCIAL_WORKER"] } }] } });
  return {
    named: named.map((u) => ({ id: u.id, name: u.name, role: u.role, area: u.oversightArea })),
    candidates: candidates.filter((c) => !c.oversightLaId).map((u) => ({ id: u.id, name: u.name, role: u.role, email: u.email })),
  };
}

async function officerScope(user: SessionUser) {
  const row = await prisma.user.findUnique({ where: { id: user.id } });
  if (!row?.oversightArea || !row.oversightLaId) throw new AuthzError("FORBIDDEN", 403);
  const schools = await prisma.organisation.findMany({ where: { laId: row.oversightLaId } });
  return { area: row.oversightArea as OversightArea, laId: row.oversightLaId, schoolIds: schools.map((s) => s.id), schools };
}

/** U5/U6: every advice request of the officer's kind in the area, and the Section G (or H) provision with delivery. */
export async function oversightView(user: SessionUser, now = new Date()) {
  const scope = await officerScope(user);
  const advice = await prisma.adviceRequest.findMany({ where: { tenantId: { in: scope.schoolIds }, adviceType: { in: ADVICE_FOR[scope.area] } } });
  const pupils = await prisma.pupil.findMany({ where: { tenantId: { in: scope.schoolIds }, status: "ACTIVE" } });
  const name = (id: string) => { const p = pupils.find((x) => x.id === id); return p ? p.preferredName || p.legalName : "Child"; };
  const school = (id: string) => scope.schools.find((s) => s.id === id)?.name ?? "";
  const plans = await prisma.ehcpVersion.findMany({ where: { status: "CURRENT", pupilId: { in: pupils.map((p) => p.id) } } });
  const items = (await prisma.provisionItem.findMany({ where: { planVersionId: { in: plans.map((p) => p.id) } } })).filter((i) => areaOf(i.section) === scope.area);
  const since = new Date(now.getTime() - 42 * 86_400_000);
  const sessions = items.length ? await prisma.expectedSession.findMany({ where: { provisionItemId: { in: items.map((i) => i.id) }, startsAt: { gte: since, lte: now } } }) : [];
  const assignees = await prisma.user.findMany({ where: { id: { in: items.map((i) => i.assigneeUserId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  return {
    area: scope.area,
    // Council officers open the record through their area access; health and care officers see only this view.
    canOpen: ["LA_USER", "LA_ADMIN"].includes(user.role),
    areaLabel: OVERSIGHT_AREAS[scope.area],
    advice: advice
      .sort((a, b) => a.dueBy.getTime() - b.dueBy.getTime())
      .map((a) => ({ id: a.id, pupilId: a.pupilId, child: name(a.pupilId), school: school(a.tenantId), adviser: a.adviserName, status: a.status, dueBy: a.dueBy, overdue: a.status === "REQUESTED" && a.dueBy < now, signedOffAt: a.signedOffAt })),
    provision: items.map((i) => {
      const mine = sessions.filter((s) => s.provisionItemId === i.id);
      return {
        id: i.id,
        pupilId: i.pupilId,
        child: name(i.pupilId),
        school: school(i.tenantId),
        ref: i.itemRef,
        wording: i.wordingAsIssued,
        assignee: assignees.find((a) => a.id === i.assigneeUserId)?.name ?? null,
        expected: mine.length,
        delivered: mine.filter((s) => s.status === "DELIVERED" || s.status === "ALTERED").length,
        missed: mine.filter((s) => s.status === "MISSED" || s.status === "NO_RECORD").length,
      };
    }),
  };
}

/** U5/U6: give an advice request to another adviser, with a reason. */
export async function reassignAdvice(user: SessionUser, adviceId: string, toUserId: string, reason: string) {
  const scope = await officerScope(user);
  const ar = await prisma.adviceRequest.findUnique({ where: { id: adviceId } });
  if (!ar || !scope.schoolIds.includes(ar.tenantId) || !ADVICE_FOR[scope.area].includes(ar.adviceType)) throw new AuthzError("NOT_FOUND", 404);
  if (!["REQUESTED", "CHANGES_REQUESTED"].includes(ar.status)) throw new AuthzError("ALREADY_SUBMITTED", 409);
  if (!reason.trim()) throw new AuthzError("REASON_REQUIRED", 400);
  const to = await prisma.user.findUnique({ where: { id: toUserId } });
  if (!to || to.accessRevokedAt || !PROFESSIONAL_ROLES.includes(to.role)) throw new AuthzError("INVALID_PERSON", 400);
  await prisma.adviceRequest.update({ where: { id: ar.id }, data: { adviserUserId: to.id, adviserName: to.name, adviserEmail: to.email } });
  // The new adviser reaches only the advice task, as any adviser does (U13 advice-only link).
  const now = new Date();
  const link = await prisma.caseLink.findFirst({ where: { pupilId: ar.pupilId, userId: to.id, endedAt: null } });
  if (!link) await prisma.caseLink.create({ data: { caseId: ar.caseId, pupilId: ar.pupilId, userId: to.id, scope: "ADVICE", basis: "Advice reassigned by the area's designated officer", startsAt: now, endsAt: new Date(now.getTime() + 180 * 86_400_000), grantedById: user.id } });
  await notify([to.id], "review", "You have been asked to give advice for an EHC needs assessment", `/app/pupils/${ar.pupilId}`);
  await writeAudit({ tenantId: ar.tenantId, actorId: user.id, actorRole: user.role, action: "ADVICE_REASSIGNED", entityType: "AdviceRequest", entityId: ar.id, after: { toUserId: to.id, reason: reason.slice(0, 500) } });
}

/** U5/U6: the designated officer signs off submitted advice before the council relies on it. */
export async function signOffAdvice(user: SessionUser, adviceId: string) {
  const scope = await officerScope(user);
  const ar = await prisma.adviceRequest.findUnique({ where: { id: adviceId } });
  if (!ar || !scope.schoolIds.includes(ar.tenantId) || !ADVICE_FOR[scope.area].includes(ar.adviceType)) throw new AuthzError("NOT_FOUND", 404);
  if (ar.status !== "SUBMITTED") throw new AuthzError("NOT_SUBMITTED", 409);
  await prisma.adviceRequest.update({ where: { id: ar.id }, data: { signedOffAt: new Date(), signedOffById: user.id } });
  await writeAudit({ tenantId: ar.tenantId, actorId: user.id, actorRole: user.role, action: "ADVICE_SIGNED_OFF", entityType: "AdviceRequest", entityId: ar.id });
}

/* ---------------- U11: delegation within a service ---------------- */

export const MAX_DELEGATION_DAYS = 90;
const DELEGATING_ROLES: Role[] = [...PROFESSIONAL_ROLES, "LA_USER"];

export async function createDelegation(user: SessionUser, toUserId: string, startsAt: Date, endsAt: Date, reason: string) {
  if (!DELEGATING_ROLES.includes(user.role) || !user.organisationId) throw new AuthzError("FORBIDDEN", 403);
  const to = await prisma.user.findUnique({ where: { id: toUserId } });
  // Same service: same organisation and the same kind of professional.
  if (!to || to.id === user.id || to.accessRevokedAt || to.organisationId !== user.organisationId || to.role !== user.role) throw new AuthzError("NOT_SAME_SERVICE", 400);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) throw new AuthzError("INVALID_DATES", 400);
  if (endsAt.getTime() - startsAt.getTime() > MAX_DELEGATION_DAYS * 86_400_000) throw new AuthzError("TOO_LONG", 400);
  if (!reason.trim()) throw new AuthzError("REASON_REQUIRED", 400);
  const row = await prisma.delegation.create({ data: { fromUserId: user.id, toUserId: to.id, startsAt, endsAt, reason: reason.slice(0, 500), createdAt: new Date() } });
  await notify([to.id], "statutory", `${user.name} has asked you to act for them until ${endsAt.toLocaleDateString("en-GB")}`, "/app/alerts");
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "DELEGATION_CREATED", entityType: "Delegation", entityId: row.id, after: { toUserId: to.id, endsAt } });
  return row;
}

export async function endDelegation(user: SessionUser, id: string) {
  const row = await prisma.delegation.findUnique({ where: { id } });
  if (!row || row.endedAt || (row.fromUserId !== user.id && row.toUserId !== user.id)) throw new AuthzError("NOT_FOUND", 404);
  await prisma.delegation.update({ where: { id }, data: { endedAt: new Date() } });
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "DELEGATION_ENDED", entityType: "Delegation", entityId: id });
}

/** People `userId` is acting for right now. */
export async function delegatorsOf(userId: string, now = new Date()) {
  const rows = await prisma.delegation.findMany({ where: { toUserId: userId, endedAt: null } });
  return rows.filter((r) => r.startsAt <= now && r.endsAt > now).map((r) => r.fromUserId);
}

export async function delegationsFor(user: SessionUser) {
  const rows = await prisma.delegation.findMany({ where: { OR: [{ fromUserId: user.id }, { toUserId: user.id }], endedAt: null } });
  const people = await prisma.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.fromUserId, r.toUserId]) } }, select: { id: true, name: true } });
  const nm = (id: string) => people.find((p) => p.id === id)?.name ?? "Someone";
  const colleagues = user.organisationId ? await prisma.user.findMany({ where: { organisationId: user.organisationId, role: user.role, accessRevokedAt: null } }) : [];
  return {
    canDelegate: DELEGATING_ROLES.includes(user.role),
    delegations: rows.filter((r) => r.endsAt > new Date()).map((r) => ({ id: r.id, from: nm(r.fromUserId), to: nm(r.toUserId), mine: r.fromUserId === user.id, startsAt: r.startsAt, endsAt: r.endsAt, reason: r.reason })),
    colleagues: colleagues.filter((c) => c.id !== user.id).map((c) => ({ id: c.id, name: c.name })),
  };
}

/* ---------------- U10: provider notes stay private ---------------- */

export async function providerNotes(user: SessionUser, pupilId: string) {
  return (await prisma.providerNote.findMany({ where: { pupilId, authorId: user.id } })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function addProviderNote(user: SessionUser, pupil: { id: string; tenantId: string }, body: string) {
  if (!PROFESSIONAL_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
  if (!body.trim()) throw new AuthzError("BODY_REQUIRED", 400);
  return prisma.providerNote.create({ data: { pupilId: pupil.id, tenantId: pupil.tenantId, authorId: user.id, body: body.slice(0, 5000), createdAt: new Date() } });
}

/** Share one note with the school's SENCo: it becomes an observation (SENCo only, the author's usual class). */
export async function shareProviderNote(user: SessionUser, id: string) {
  const note = await prisma.providerNote.findUnique({ where: { id } });
  if (!note || note.authorId !== user.id) throw new AuthzError("NOT_FOUND", 404);
  if (note.sharedAt) throw new AuthzError("ALREADY_SHARED", 409);
  const { defaultSensitivity } = await import("./sensitivity");
  const sensitivity = defaultSensitivity(user.role, "observation");
  const obs = await prisma.observation.create({
    data: { pupilId: note.pupilId, tenantId: note.tenantId, authorId: user.id, authorRole: user.role, body: note.body, audience: "SENCO_ONLY", approvalStatus: "SUBMITTED", sensitivity, sensitiveReviewNeeded: sensitivity !== "S1" },
  });
  await prisma.providerNote.update({ where: { id }, data: { sharedAt: new Date(), sharedObservationId: obs.id } });
  await writeAudit({ tenantId: note.tenantId, actorId: user.id, actorRole: user.role, action: "PROVIDER_NOTE_SHARED", entityType: "Observation", entityId: obs.id });
  return obs;
}
