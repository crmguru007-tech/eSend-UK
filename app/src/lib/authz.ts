import { writeAudit } from "./audit";
import { NextResponse } from "next/server";
import type { Pupil, Role } from "@prisma/client";
import { prisma } from "./db";
import { hasRecentAuth, type SessionUser } from "./auth";
import { canAmendPlan, canImportPlan, isParentPool } from "./rbac";

/**
 * Per-school (tenant) authorization. Every route that touches pupil data resolves the pupil
 * the request is really about (from the record id, never from the caller's own organisation)
 * and checks the caller against THAT pupil's home school.
 *
 * Access modes, from weakest to strongest:
 *  - "read":   may view the pupil (linked parent, LA of the home school, assigned/lead staff,
 *              dual-registration school).
 *  - "record": may add school-record entries (delivery, observations, ratings, reports).
 *              Staff only: never parents, never LA.
 *  - "home":   a school leader (SENCo, head, school admin, DPO) at the pupil's HOME school.
 *              Needed for approvals, access management, SAR export, review packs.
 *  - "plan":   may import/activate/amend the official EHCP (Layer 1): the LA that the home school
 *              belongs to, or the SENCo / school admin of the home school.
 */
/** "full": read the whole record; a commissioned provider (U9) is limited to the provision they deliver. */
export type AccessMode = "read" | "record" | "home" | "plan" | "full";
/**
 * U9 and L38: outside professionals (commissioned providers, health, social care and others) see only what they
 * are involved in: the provision they deliver, the outcomes, their advice and their own entries, unless the
 * school's SENCo or head has granted them the whole record of that child.
 */
export const LIMITED_PROVIDER_ROLES: Role[] = ["OTHER_PROVIDER", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL"];

/** True when this person sees the narrow view of this child. */
export async function limitedView(user: Pick<SessionUser, "id" | "role">, pupilId: string, now = new Date()) {
  if (!LIMITED_PROVIDER_ROLES.includes(user.role)) return false;
  const grants = await prisma.fullRecordGrant.findMany({ where: { pupilId, userId: user.id, endedAt: null } });
  if (grants.some((g) => !g.endsAt || g.endsAt > now)) return false;
  // A READ case link (U13) is itself the school's decision to let this person read the record.
  const links = await prisma.caseLink.findMany({ where: { pupilId, userId: user.id, endedAt: null, scope: "READ" } });
  return !links.some((l) => l.startsAt <= now && (!l.endsAt || l.endsAt > now));
}

export const HOME_LEAD_ROLES: Role[] = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN", "DPO"];
const PLAN_SCHOOL_ROLES: Role[] = ["SENCO", "SCHOOL_ADMIN", "HEADTEACHER"];

/** 360 feedback (video 2): may this role load plans for this school, under the school's own choice? */
export async function planLoaderAllowed(role: Role, schoolId: string) {
  if (role === "SENCO") return true;
  const { getSettings } = await import("./settings");
  const s = await getSettings(schoolId);
  if (role === "SCHOOL_ADMIN") return s.planLoadSchoolAdmin === 1;
  if (role === "HEADTEACHER") return s.planLoadHeadteacher === 1;
  if (role === "LA_USER" || role === "LA_ADMIN") return s.planLoadCouncil === 1;
  return false;
}

export class AuthzError extends Error {
  constructor(
    public code: string,
    public status: number = 403
  ) {
    super(code);
  }
}

const forbidden = (code = "FORBIDDEN") => new AuthzError(code, 403);

/** Q11: for a download opened as a link, send the person to confirm who they are, then back to the download. */
export function reauthRedirect(user: SessionUser, req: Request) {
  if (hasRecentAuth(user)) return null;
  const url = new URL(req.url);
  return NextResponse.redirect(new URL(`/reauth?next=${encodeURIComponent(url.pathname + url.search)}`, url), 303);
}

/** Q11: exporting, amending, issuing and permission changes need a sign-in or re-authentication in the last 15 minutes. */
export function requireRecentAuth(user: SessionUser) {
  if (!hasRecentAuth(user)) throw new AuthzError("REAUTH_REQUIRED", 401);
}
const notFound = () => new AuthzError("NOT_FOUND", 404);

/** Turn an AuthzError into a JSON response; rethrow anything else. */
export function authzErrorResponse(e: unknown) {
  if (e instanceof AuthzError) {
    return NextResponse.json({ error: e.code }, { status: e.status });
  }
  throw e;
}

/** Run a route body and convert authorization failures into 401/403/404 JSON. */
export async function withAuthz(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    return authzErrorResponse(e);
  }
}

function isLaRole(role: Role) {
  return canAmendPlan(role);
}

/** True when `user` is in the LA that the pupil's home school belongs to. */
async function inPupilsLa(user: SessionUser, pupil: Pupil) {
  if (!isLaRole(user.role) || !user.organisationId) return false;
  const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
  return Boolean(school?.laId && school.laId === user.organisationId);
}

/** Q12: an open break-glass grant for this person and child. */
async function activeGrant(userId: string, pupilId: string, now = new Date()) {
  const rows = await prisma.breakGlassAccess.findMany({ where: { userId, pupilId, endedAt: null } });
  return rows.some((r) => r.startsAt && r.endsAt && r.startsAt <= now && r.endsAt > now);
}

/** How often the same refused attempt (person, child, kind of access) is written to the audit log. */
export const REFUSAL_LOG_WINDOW_MS = 10 * 60_000;

/**
 * Security (UK GDPR Article 32): a refused attempt to open or act on a child's record is logged, as views,
 * changes and downloads are. The log entry is for the school, the DPO and the council; the person refused still
 * gets the same answer as any other refusal, so a blocked adult cannot tell a block exists (A4).
 */
async function logRefusal(user: SessionUser, pupilId: string, mode: AccessMode, code: string, now = new Date()) {
  try {
    const pupil = await prisma.pupil.findUnique({ where: { id: pupilId }, select: { tenantId: true } });
    if (!pupil) return;
    const recent = await prisma.auditEvent.findFirst({
      where: { action: "PUPIL_ACCESS_REFUSED", actorId: user.id, entityId: pupilId, createdAt: { gte: new Date(now.getTime() - REFUSAL_LOG_WINDOW_MS) } },
    });
    if (recent) return;
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "PUPIL_ACCESS_REFUSED", entityType: "Pupil", entityId: pupilId, after: { mode, reason: code } });
  } catch {
    // Logging must never turn a refusal into a different error.
  }
}

export async function requirePupilAccess(
  user: SessionUser,
  pupilId: string,
  mode: AccessMode = "read"
): Promise<Pupil> {
  try {
    return await checkPupilAccess(user, pupilId, mode);
  } catch (e) {
    if (e instanceof AuthzError && e.status === 403 && pupilId && typeof pupilId === "string") await logRefusal(user, pupilId, mode, e.code);
    throw e;
  }
}

async function checkPupilAccess(user: SessionUser, pupilId: string, mode: AccessMode): Promise<Pupil> {
  if (mode === "full") {
    const pupil = await checkPupilAccess(user, pupilId, "read");
    if (await limitedView(user, pupil.id)) throw forbidden("PROVIDER_LIMITED_VIEW");
    return pupil;
  }
  if (!pupilId || typeof pupilId !== "string") throw notFound();
  if (user.role === "SYSTEM_ADMIN") {
    // Q12: supplier support only through a time-limited grant the school approved. Read only.
    if (mode === "read" && (await activeGrant(user.id, pupilId))) {
      const p = await prisma.pupil.findUnique({ where: { id: pupilId } });
      if (p) return p;
    }
    throw forbidden("SYSADMIN_NO_PUPIL");
  }

  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) throw notFound();

  const blocked = await prisma.accessBlock.findFirst({ where: { pupilId, blockedUserId: user.id } });
  // Same answer as any other refusal, so a blocked adult cannot tell a block exists (A4).
  if (blocked) throw forbidden();

  const home = Boolean(user.organisationId) && user.organisationId === pupil.tenantId;

  // Families: read only, and only for linked children.
  if (isParentPool(user.role)) {
    if (mode !== "read") throw forbidden();
    const link = await prisma.parentPupilLink.findFirst({ where: { pupilId, parentUserId: user.id } });
    if (!link) throw forbidden();
    return pupil;
  }

  // Local authority: only pupils at schools in its own area; may read and work on the plan.
  if (isLaRole(user.role)) {
    if (mode !== "read" && mode !== "plan") throw forbidden();
    // 360 feedback (video 2): the council sends plans straight in only where the school allows it.
    if (mode === "plan" && !(await planLoaderAllowed(user.role, pupil.tenantId))) throw forbidden("SCHOOL_DOES_NOT_ALLOW");
    if (!(await inPupilsLa(user, pupil))) {
      // Q12: emergency safeguarding access to a child outside the council's area, read only.
      if (mode === "read" && (await activeGrant(user.id, pupilId))) return pupil;
      throw forbidden();
    }
    return pupil;
  }

  if (mode === "plan") {
    if (!canImportPlan(user.role) || !PLAN_SCHOOL_ROLES.includes(user.role) || !home) throw forbidden();
    if (!(await planLoaderAllowed(user.role, pupil.tenantId))) throw forbidden("SCHOOL_DOES_NOT_ALLOW");
    return pupil;
  }

  if (mode === "home") {
    if (!home || !HOME_LEAD_ROLES.includes(user.role)) throw forbidden();
    return pupil;
  }

  // "read" / "record" for school and partner staff.
  if (home && HOME_LEAD_ROLES.includes(user.role)) return pupil;

  const assignment = await prisma.pupilAssignment.findFirst({
    where: { pupilId, userId: user.id, active: true },
  });
  if (assignment) {
    // R5: school staff cannot open children's records until the school has named a safeguarding lead.
    if (home && !(await prisma.user.findFirst({ where: { organisationId: pupil.tenantId, designatedSafeguardingLead: true, accessRevokedAt: null } }))) throw forbidden("DSL_NOT_NAMED");
    return pupil;
  }

  // KCSIE Part 2: the designated safeguarding lead must be able to see safeguarding information on any child at
  // their school, so a named lead may read (not record on) every record there.
  if (home && mode === "read" && (await prisma.user.findFirst({ where: { id: user.id, designatedSafeguardingLead: true } }))) return pupil;

  // U13: a case link with a scope and an end date. READ links read; PROVISION links may also record.
  // Advice links reach only the advice screens (lib/advice.ts), never the whole record.
  const now = new Date();
  const links = await prisma.caseLink.findMany({ where: { pupilId, userId: user.id, endedAt: null } });
  const link = links.find((l) => (l.scope === "READ" || l.scope === "PROVISION") && l.startsAt <= now && (!l.endsAt || l.endsAt > now));
  if (link && (mode === "read" || (mode === "record" && link.scope === "PROVISION"))) return pupil;

  // U11: someone acting for a colleague in the same service has that colleague's access, for the set period.
  const delegations = (await prisma.delegation.findMany({ where: { toUserId: user.id, endedAt: null } })).filter((d) => d.startsAt <= now && d.endsAt > now);
  for (const d of delegations) {
    if (await prisma.pupilAssignment.findFirst({ where: { pupilId, userId: d.fromUserId, active: true } })) return pupil;
    const theirs = await prisma.caseLink.findMany({ where: { pupilId, userId: d.fromUserId, endedAt: null } });
    const l = theirs.find((x) => (x.scope === "READ" || x.scope === "PROVISION") && x.startsAt <= now && (!x.endsAt || x.endsAt > now));
    if (l && (mode === "read" || (mode === "record" && l.scope === "PROVISION"))) return pupil;
  }

  // Dual registration (A10): leaders at the other registered school may read; they may also record
  // only if the home school allowed it. Plan work and home-school decisions stay with the home school.
  if (!home && user.organisationId && HOME_LEAD_ROLES.includes(user.role)) {
    const dual = await prisma.dualRegistration.findFirst({
      where: { pupilId, otherTenantId: user.organisationId, endedAt: null },
    });
    if (dual && (mode === "read" || (mode === "record" && dual.secondSchoolMay === "RECORD"))) return pupil;
  }

  throw forbidden();
}

function asId(v: unknown) {
  return typeof v === "string" && v ? v : "";
}

export async function requirePlanAccess(user: SessionUser, planId: string, mode: AccessMode) {
  const plan = await prisma.ehcpVersion.findUnique({ where: { id: asId(planId) } });
  if (!plan) throw notFound();
  const pupil = await requirePupilAccess(user, plan.pupilId, mode);
  if (plan.tenantId !== pupil.tenantId) throw forbidden("TENANT_MISMATCH");
  return { plan, pupil };
}

export async function requireProvisionAccess(user: SessionUser, provisionId: string, mode: AccessMode) {
  const provision = await prisma.provisionItem.findUnique({ where: { id: asId(provisionId) } });
  if (!provision) throw notFound();
  const pupil = await requirePupilAccess(user, provision.pupilId, mode);
  if (provision.tenantId !== pupil.tenantId) throw forbidden("TENANT_MISMATCH");
  return { provision, pupil };
}

export async function requireOutcomeAccess(user: SessionUser, outcomeId: string, mode: AccessMode) {
  const outcome = await prisma.outcome.findUnique({ where: { id: asId(outcomeId) } });
  if (!outcome) throw notFound();
  const pupil = await requirePupilAccess(user, outcome.pupilId, mode);
  if (outcome.tenantId !== pupil.tenantId) throw forbidden("TENANT_MISMATCH");
  return { outcome, pupil };
}

export async function requireDeliveryRecordAccess(user: SessionUser, recordId: string, mode: AccessMode) {
  const record = await prisma.deliveryRecord.findUnique({ where: { id: asId(recordId) } });
  if (!record) throw notFound();
  const pupil = await requirePupilAccess(user, record.pupilId, mode);
  return { record, pupil };
}

export async function requireConcernAccess(user: SessionUser, concernId: string, mode: AccessMode) {
  const concern = await prisma.concern.findUnique({ where: { id: asId(concernId) } });
  if (!concern) throw notFound();
  const pupil = await requirePupilAccess(user, concern.pupilId, mode);
  // R3/R4: a concern held back from this person is not there for them.
  if (await prisma.recordHold.findFirst({ where: { pupilId: concern.pupilId, hiddenFromUserId: user.id, entityType: "concern", entityId: concern.id, liftedAt: null } })) throw notFound();
  return { concern, pupil };
}

export async function requireReportAccess(user: SessionUser, reportId: string, mode: AccessMode) {
  const report = await prisma.report.findUnique({ where: { id: asId(reportId) } });
  if (!report) throw notFound();
  const pupil = await requirePupilAccess(user, report.pupilId, mode);
  return { report, pupil };
}

export async function requireReviewPackAccess(user: SessionUser, packId: string, mode: AccessMode) {
  const pack = await prisma.reviewPack.findUnique({ where: { id: asId(packId) } });
  if (!pack) throw notFound();
  const pupil = await requirePupilAccess(user, pack.pupilId, mode);
  return { pack, pupil };
}

/** Staff user ids that may be assigned work for a pupil: active staff of the pupil's home school. */
export async function requireSchoolStaff(userId: string, tenantId: string) {
  const staff = await prisma.user.findUnique({ where: { id: asId(userId) } });
  if (
    !staff ||
    staff.organisationId !== tenantId ||
    staff.accessRevokedAt ||
    !["SENCO", "TA", "TEACHER", "SCHOOL_ADMIN", "HEADTEACHER"].includes(staff.role)
  ) {
    throw new AuthzError("INVALID_ASSIGNEE", 400);
  }
  return staff;
}

/** Outside professionals who deliver provision for a service (health, social care, other providers). */
export const PROFESSIONAL_ROLES: Role[] = ["HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"];

/**
 * Someone a SENCo may make responsible for a provision item (C2): staff of the pupil's school, or an
 * outside professional, who is then assigned to the pupil so they can record it (D6).
 */
export async function requireAssignee(userId: string, pupil: Pupil) {
  const person = await prisma.user.findUnique({ where: { id: asId(userId) } });
  if (!person || person.accessRevokedAt) throw new AuthzError("INVALID_ASSIGNEE", 400);
  if (PROFESSIONAL_ROLES.includes(person.role)) {
    // Only professionals already linked to this school: invited by it, or assigned to one of its pupils.
    if (person.organisationId !== pupil.tenantId) {
      const assigned = await prisma.pupilAssignment.findMany({ where: { userId: person.id, active: true } });
      const linked = assigned.length
        ? await prisma.pupil.findFirst({ where: { id: { in: assigned.map((a) => a.pupilId) }, tenantId: pupil.tenantId } })
        : null;
      if (!linked) throw new AuthzError("INVALID_ASSIGNEE", 400);
    }
    await prisma.pupilAssignment.upsert({
      where: { pupilId_userId: { pupilId: pupil.id, userId: person.id } },
      create: { pupilId: pupil.id, userId: person.id, active: true },
      update: { active: true },
    });
    return person;
  }
  return requireSchoolStaff(person.id, pupil.tenantId);
}

const SENIOR_SCHOOL_ROLES: Role[] = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN", "DPO"];
const USER_ADMIN_ROLES: Role[] = ["SCHOOL_ADMIN", "SENCO", "LA_ADMIN", "SYSTEM_ADMIN"];

/**
 * Who may revoke a user's access:
 *  - system admin: anyone except themselves;
 *  - LA admin: users in their own LA organisation;
 *  - school admin / SENCo: staff of their own school (not system/LA accounts), and parents
 *    linked to a pupil at their school.
 */
export async function requireCanAdministerUser(actor: SessionUser, targetUserId: string) {
  if (!USER_ADMIN_ROLES.includes(actor.role)) throw forbidden();
  const target = await prisma.user.findUnique({ where: { id: asId(targetUserId) } });
  if (!target) throw notFound();
  if (target.id === actor.id) throw forbidden("CANNOT_REVOKE_SELF");
  if (actor.role === "SYSTEM_ADMIN") return target;
  if (target.role === "SYSTEM_ADMIN") throw forbidden();
  if (!actor.organisationId) throw forbidden();

  if (actor.role === "LA_ADMIN") {
    if (target.organisationId !== actor.organisationId) throw forbidden();
    return target;
  }

  // School roles
  if (isLaRole(target.role)) throw forbidden();
  if (isParentPool(target.role)) {
    const links = await prisma.parentPupilLink.findMany({ where: { parentUserId: target.id } });
    const pupilIds = links.map((l) => l.pupilId);
    const ownPupil = pupilIds.length
      ? await prisma.pupil.findFirst({ where: { id: { in: pupilIds }, tenantId: actor.organisationId } })
      : null;
    if (!ownPupil) throw forbidden();
    return target;
  }
  if (target.organisationId !== actor.organisationId) throw forbidden();
  // Senior school accounts are managed only by the headteacher or school admin, matching who may invite them.
  if (SENIOR_SCHOOL_ROLES.includes(target.role) && actor.role !== "HEADTEACHER" && actor.role !== "SCHOOL_ADMIN") {
    throw forbidden();
  }
  return target;
}

/** Tenant ids whose pupils a user may list (their school, or the schools in their LA). */
/** Pupils this user has been blocked from (A4), to leave out of every list. */
export async function blockedPupilIds(userId: string): Promise<string[]> {
  const rows = await prisma.accessBlock.findMany({ where: { blockedUserId: userId }, select: { pupilId: true } });
  return rows.map((r) => r.pupilId);
}

/** Roles that browse their whole school's (or LA's) pupil list; everyone else sees assigned pupils only (A2). */
export function listsWholeSchool(role: Role) {
  return HOME_LEAD_ROLES.includes(role) || isLaRole(role);
}

/** A10: pupils dual-registered at the caller's school, for its leaders' pupil list. */
export async function dualPupilIds(user: SessionUser): Promise<string[]> {
  if (!user.organisationId || isLaRole(user.role) || !HOME_LEAD_ROLES.includes(user.role)) return [];
  const rows = await prisma.dualRegistration.findMany({ where: { otherTenantId: user.organisationId, endedAt: null } });
  return rows.map((r) => r.pupilId);
}

/** A8: a family member may comment, raise concerns or contribute only with FULL access for this pupil. */
export async function requireFamilyWrite(user: SessionUser, pupilId: string) {
  if (!isParentPool(user.role)) return;
  const link = await prisma.parentPupilLink.findFirst({ where: { pupilId, parentUserId: user.id } });
  if (!link || (link.access ?? "FULL") !== "FULL") throw forbidden("VIEW_ONLY");
}

/** J6: an LA user may amend plans only while their LA admin has not withdrawn the permission. */
/** V11 (part): LA users with the Decide permission record statutory decisions. */
export async function mayDecide(user: SessionUser) {
  if (!canAmendPlan(user.role)) return false;
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { planDecideAllowed: true } });
  return row?.planDecideAllowed !== false;
}

export async function mayAmendPlans(user: SessionUser) {
  if (!canAmendPlan(user.role)) return false;
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { planAmendAllowed: true } });
  return row?.planAmendAllowed !== false;
}

export async function listableTenantIds(user: SessionUser): Promise<string[]> {
  if (!user.organisationId || user.role === "SYSTEM_ADMIN") return [];
  if (!listsWholeSchool(user.role)) return [];
  if (isLaRole(user.role)) {
    const schools = await prisma.organisation.findMany({ where: { laId: user.organisationId } });
    return schools.map((s) => s.id);
  }
  return [user.organisationId];
}
