import { addDays } from "date-fns";
import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { addWorkingDays } from "./request-rules";
import { isParentPool } from "./rbac";

/**
 * Epic Q: access, disclosure and data protection. UK GDPR Articles 5(1)(f) and 32 (security and
 * need-to-know), Article 15 (access), Article 30 (records of processing) and the Data (Use and Access)
 * Act 2025 s103 (complaints to the controller, in force 19 June 2026).
 */

const DAY = 86_400_000;
const SCHOOL_LEADS: Role[] = ["HEADTEACHER", "SENCO", "DPO"];
const ROLE_LABEL: Record<string, string> = {
  SENCO: "SENCo",
  HEADTEACHER: "Headteacher",
  SCHOOL_ADMIN: "School administrator",
  DPO: "Data protection officer",
  TA: "Teaching assistant",
  TEACHER: "Teacher",
  LA_USER: "Council SEN officer",
  LA_ADMIN: "Council SEN manager",
  HEALTH_PROFESSIONAL: "Health professional",
  SOCIAL_WORKER: "Social worker",
  EXTERNAL_PROFESSIONAL: "Outside professional",
  OTHER_PROVIDER: "Other provider",
  PARENT: "Parent or carer",
  PUPIL: "Pupil",
  SYSTEM_ADMIN: "eSEND support",
};
export const roleLabel = (r: string | null | undefined) => (r ? ROLE_LABEL[r] ?? r : "Unknown");

async function usersIn(orgId: string | null | undefined, roles: Role[]) {
  if (!orgId) return [];
  return prisma.user.findMany({ where: { organisationId: orgId, role: { in: roles }, accessRevokedAt: null } });
}

/* ---------------- Q6: who has looked at the record ---------------- */

/** Log a view of a pupil's record, at most once an hour per person and pupil. */
export async function logRecordView(user: SessionUser, pupilId: string, tenantId: string, now = new Date()) {
  const recent = await prisma.auditEvent.findFirst({
    where: { action: "PUPIL_RECORD_VIEWED", actorId: user.id, entityId: pupilId, createdAt: { gte: new Date(now.getTime() - 3600_000) } },
  });
  if (recent) return false;
  await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "PUPIL_RECORD_VIEWED", entityType: "Pupil", entityId: pupilId });
  return true;
}

/** Q6: views of the record for the family: organisation and role, never a member of staff's name. */
export async function accessLogForFamily(pupilId: string, since = new Date(Date.now() - 365 * DAY)) {
  const views = await prisma.auditEvent.findMany({ where: { action: "PUPIL_RECORD_VIEWED", entityId: pupilId, createdAt: { gte: since } } });
  const actors = await prisma.user.findMany({ where: { id: { in: [...new Set(views.map((v) => v.actorId).filter(Boolean) as string[])] } } });
  const orgs = await prisma.organisation.findMany({ where: { id: { in: [...new Set(actors.map((a) => a.organisationId).filter(Boolean) as string[])] } } });
  return views
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 500)
    .map((v) => {
      const a = actors.find((x) => x.id === v.actorId);
      const family = a && isParentPool(a.role);
      return {
        id: v.id,
        at: v.createdAt,
        role: roleLabel(v.actorRole),
        // A family member's own views are shown as theirs; staff are named by organisation only.
        organisation: family ? "Family" : orgs.find((o) => o.id === a?.organisationId)?.name ?? "Outside organisation",
      };
    });
}

/* ---------------- Q5: who can see the plan ---------------- */

export async function whoCanSee(pupilId: string) {
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } });
  const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
  const la = school?.laId ? await prisma.organisation.findUnique({ where: { id: school.laId } }) : null;
  const now = new Date();
  const [assignments, links, duals, parents, glass] = await Promise.all([
    prisma.pupilAssignment.findMany({ where: { pupilId, active: true } }),
    prisma.caseLink.findMany({ where: { pupilId, endedAt: null } }),
    prisma.dualRegistration.findMany({ where: { pupilId, endedAt: null } }),
    prisma.parentPupilLink.findMany({ where: { pupilId } }),
    prisma.breakGlassAccess.findMany({ where: { pupilId, endedAt: null } }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...assignments.map((a) => a.userId), ...links.map((l) => l.userId)] } } });
  const otherOrgs = await prisma.organisation.findMany({
    where: { id: { in: [...people.map((p) => p.organisationId), ...duals.map((d) => d.otherTenantId)].filter(Boolean) as string[] } },
  });
  const orgName = (id: string | null | undefined) => otherOrgs.find((o) => o.id === id)?.name ?? (id === school?.id ? school?.name : undefined) ?? "Outside organisation";
  const rows: { organisation: string; role: string; why: string; until?: Date | null; linkId?: string; consentBased?: boolean }[] = [];
  rows.push({ organisation: school?.name ?? "School", role: "Headteacher, SENCo, school administrator and data protection officer", why: "The school that holds the record" });
  for (const a of assignments) {
    const p = people.find((x) => x.id === a.userId);
    if (!p || p.accessRevokedAt) continue;
    rows.push({ organisation: orgName(p.organisationId), role: roleLabel(p.role), why: "Works with your child" });
  }
  for (const l of links) {
    if (l.endsAt && l.endsAt < now) continue;
    const p = people.find((x) => x.id === l.userId);
    if (!p) continue;
    rows.push({
      organisation: orgName(p.organisationId),
      role: roleLabel(p.role),
      why: `${l.scope === "ADVICE" ? "Giving advice" : l.scope === "PROVISION" ? "Delivering support" : "Reading the record"}: ${l.basis}`,
      until: l.endsAt,
      linkId: l.id,
      consentBased: /consent/i.test(l.basis),
    });
  }
  for (const d of duals) rows.push({ organisation: orgName(d.otherTenantId), role: "School leaders", why: "Your child is also registered there" });
  if (la) rows.push({ organisation: la.name, role: "Council SEN team", why: "The council that maintains the plan" });
  for (const g of glass) {
    if (!g.startsAt || !g.endsAt || g.endsAt < now) continue;
    rows.push({ organisation: g.kind === "SUPPORT" ? "eSEND support" : "Council (emergency access)", role: g.kind === "SUPPORT" ? "Support engineer" : "Council SEN manager", why: g.kind === "SUPPORT" ? "Fixing a problem, approved by the school" : "Urgent safeguarding access", until: g.endsAt });
  }
  rows.push({ organisation: "Family", role: "Parents and carers linked to your child", why: `${parents.length} linked` });
  return rows;
}

/** Q5 and Q6: a family asks for a change to who can see the plan, or queries an entry in the access log. */
export async function raiseAccessRequest(user: SessionUser, pupilId: string, tenantId: string, body: string) {
  const r = await prisma.accessChangeRequest.create({ data: { pupilId, tenantId, raisedById: user.id, body, status: "OPEN", createdAt: new Date() } });
  const leads = await usersIn(tenantId, ["HEADTEACHER", "DPO"]);
  await notify(leads.map((l) => l.id), "concern", "A family asked about who can see their child's record", `/app/pupils/${pupilId}`);
  await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "ACCESS_CHANGE_REQUESTED", entityType: "AccessChangeRequest", entityId: r.id });
  return r;
}

export async function decideAccessRequest(user: SessionUser, id: string, agreed: boolean, note: string) {
  const r = await prisma.accessChangeRequest.findUnique({ where: { id } });
  if (!r) throw new AuthzError("NOT_FOUND", 404);
  const school = await prisma.organisation.findUnique({ where: { id: r.tenantId } });
  const mayDecide =
    (["HEADTEACHER", "DPO", "SENCO"].includes(user.role) && user.organisationId === r.tenantId) ||
    (["LA_USER", "LA_ADMIN"].includes(user.role) && !!school?.laId && school.laId === user.organisationId);
  if (!mayDecide) throw new AuthzError("FORBIDDEN", 403);
  if (r.status !== "OPEN") throw new AuthzError("ALREADY_DECIDED", 409);
  const updated = await prisma.accessChangeRequest.update({ where: { id }, data: { status: agreed ? "AGREED" : "REFUSED", decidedById: user.id, decisionNote: note, decidedAt: new Date() } });
  await notify([r.raisedById], "decision", "There is an answer to your question about who can see the record", `/app/pupils/${r.pupilId}`);
  await writeAudit({ tenantId: r.tenantId, actorId: user.id, actorRole: user.role, action: "ACCESS_CHANGE_DECIDED", entityType: "AccessChangeRequest", entityId: id, after: { status: updated.status } });
  return updated;
}

/* ---------------- Q8: withdrawing consent ends that service's access ---------------- */

export async function withdrawLinkConsent(user: SessionUser, pupilId: string, linkId: string, reason: string) {
  const link = await prisma.caseLink.findUnique({ where: { id: linkId } });
  if (!link || link.pupilId !== pupilId || link.endedAt) throw new AuthzError("NOT_FOUND", 404);
  if (!/consent/i.test(link.basis)) throw new AuthzError("NOT_CONSENT_BASED", 409);
  // Takes effect on the service's next request: every request checks the link (well within 60 seconds).
  await prisma.caseLink.update({ where: { id: link.id }, data: { endedAt: new Date(), endedReason: `Family withdrew consent: ${reason}`.slice(0, 300) } });
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } });
  const officers = await prisma.pupilAssignment.findMany({ where: { pupilId, active: true } });
  const officerUsers = await prisma.user.findMany({ where: { id: { in: officers.map((o) => o.userId) }, role: { in: ["LA_USER", "LA_ADMIN"] } } });
  const leads = await usersIn(pupil.tenantId, ["SENCO", "HEADTEACHER"]);
  await notify([link.grantedById, ...officerUsers.map((o) => o.id), ...leads.map((l) => l.id), link.userId], "statutory", "A family withdrew consent for a service to see a record. That access has ended.", `/app/pupils/${pupilId}`);
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "CONSENT_WITHDRAWN_ACCESS_ENDED", entityType: "CaseLink", entityId: link.id });
}

/* ---------------- Q9: quarterly access review ---------------- */

export const ACCESS_REVIEW_DAYS = 91;
export const ACCESS_REVIEW_GRACE_DAYS = 28;

const lastConfirmed = (r: { reviewedAt?: Date | null; createdAt?: Date | null; startsAt?: Date | null }) => r.reviewedAt ?? r.createdAt ?? r.startsAt ?? null;

/** What a headteacher (school staff assignments) or LA admin (their officers' case links) must confirm. */
export async function accessReviewList(user: SessionUser, now = new Date()) {
  const due = (d: Date | null) => !!d && now.getTime() - d.getTime() > ACCESS_REVIEW_DAYS * DAY;
  if (user.role === "HEADTEACHER" && user.organisationId) {
    const pupils = await prisma.pupil.findMany({ where: { tenantId: user.organisationId } });
    const ids = pupils.map((p) => p.id);
    const [assign, links] = await Promise.all([
      prisma.pupilAssignment.findMany({ where: { pupilId: { in: ids }, active: true } }),
      prisma.caseLink.findMany({ where: { pupilId: { in: ids }, endedAt: null } }),
    ]);
    const people = await prisma.user.findMany({ where: { id: { in: [...assign.map((a) => a.userId), ...links.map((l) => l.userId)] } } });
    const name = (id: string) => people.find((p) => p.id === id);
    const pupilName = (id: string) => {
      const p = pupils.find((x) => x.id === id);
      return p ? p.preferredName || p.legalName : "";
    };
    return [
      ...assign.map((a) => ({ kind: "assignment" as const, id: a.id, person: name(a.userId)?.name ?? "", role: roleLabel(name(a.userId)?.role), pupil: pupilName(a.pupilId), lastConfirmed: lastConfirmed(a), due: due(lastConfirmed(a)) })),
      ...links.map((l) => ({ kind: "caseLink" as const, id: l.id, person: name(l.userId)?.name ?? "", role: roleLabel(name(l.userId)?.role), pupil: pupilName(l.pupilId), lastConfirmed: lastConfirmed(l), due: due(lastConfirmed(l)) })),
    ];
  }
  if (user.role === "LA_ADMIN" && user.organisationId) {
    const officers = await prisma.user.findMany({ where: { organisationId: user.organisationId } });
    const links = await prisma.caseLink.findMany({ where: { grantedById: { in: officers.map((o) => o.id) }, endedAt: null } });
    const people = await prisma.user.findMany({ where: { id: { in: links.map((l) => l.userId) } } });
    return links.map((l) => {
      const p = people.find((x) => x.id === l.userId);
      return { kind: "caseLink" as const, id: l.id, person: p?.name ?? "", role: roleLabel(p?.role), pupil: l.pupilId, lastConfirmed: lastConfirmed(l), due: due(lastConfirmed(l)) };
    });
  }
  throw new AuthzError("FORBIDDEN", 403);
}

export async function recordAccessReview(user: SessionUser, items: { kind: "assignment" | "caseLink"; id: string; keep: boolean }[]) {
  const allowed = new Set((await accessReviewList(user)).map((i) => `${i.kind}:${i.id}`));
  let kept = 0;
  let removed = 0;
  for (const it of items.slice(0, 1000)) {
    if (!allowed.has(`${it.kind}:${it.id}`)) throw new AuthzError("NOT_YOURS_TO_REVIEW", 403);
    if (it.kind === "assignment") {
      await prisma.pupilAssignment.update({ where: { id: it.id }, data: it.keep ? { reviewedAt: new Date() } : { active: false } });
    } else {
      await prisma.caseLink.update({ where: { id: it.id }, data: it.keep ? { reviewedAt: new Date() } : { endedAt: new Date(), endedReason: "Removed at the quarterly access review" } });
    }
    if (it.keep) kept++;
    else removed++;
  }
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "ACCESS_REVIEW_RECORDED", entityType: "Organisation", entityId: user.organisationId, after: { kept, removed } });
  return { kept, removed };
}

/** Nightly: access not confirmed for a quarter plus four weeks' grace ends, and the reviewer is told. */
export async function expireUnreviewedAccess(now = new Date()) {
  const cutoff = new Date(now.getTime() - (ACCESS_REVIEW_DAYS + ACCESS_REVIEW_GRACE_DAYS) * DAY);
  const stale = (r: { reviewedAt?: Date | null; createdAt?: Date | null; startsAt?: Date | null }) => {
    const d = lastConfirmed(r);
    return !!d && d < cutoff;
  };
  const assign = (await prisma.pupilAssignment.findMany({ where: { active: true } })).filter(stale);
  const links = (await prisma.caseLink.findMany({ where: { endedAt: null } })).filter(stale);
  for (const a of assign) await prisma.pupilAssignment.update({ where: { id: a.id }, data: { active: false } });
  for (const l of links) await prisma.caseLink.update({ where: { id: l.id }, data: { endedAt: now, endedReason: "Not confirmed at the quarterly access review" } });
  const pupilIds = [...new Set([...assign.map((a) => a.pupilId), ...links.map((l) => l.pupilId)])];
  const pupils = await prisma.pupil.findMany({ where: { id: { in: pupilIds } } });
  for (const t of [...new Set(pupils.map((p) => p.tenantId))]) {
    const heads = await usersIn(t, ["HEADTEACHER"]);
    await notify(heads.map((h) => h.id), "statutory", "Some access ended because it was not confirmed at the quarterly access review", "/app/settings/access-review");
  }
  return assign.length + links.length;
}

/* ---------------- Q10: dormant accounts ---------------- */

export const DORMANT_DAYS = 90;

export async function suspendDormantAccounts(now = new Date()) {
  const cutoff = new Date(now.getTime() - DORMANT_DAYS * DAY);
  const users = await prisma.user.findMany({ where: { accessRevokedAt: null, suspendedAt: null, passwordSetRequired: false } });
  const dormant = users.filter((u) => {
    const last = u.lastLoginAt ?? u.createdAt;
    return !!last && last < cutoff;
  });
  for (const u of dormant) {
    await prisma.user.update({ where: { id: u.id }, data: { suspendedAt: now, suspendedReason: `Not used for ${DORMANT_DAYS} days` } });
    await prisma.session.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: now } });
    const admins =
      u.role === "LA_USER" || u.role === "LA_ADMIN"
        ? await usersIn(u.organisationId, ["LA_ADMIN"])
        : u.organisationId
          ? await usersIn(u.organisationId, ["HEADTEACHER", "SCHOOL_ADMIN", "SENCO"])
          : await prisma.user.findMany({ where: { role: "SYSTEM_ADMIN", accessRevokedAt: null } });
    await notify([u.id], "statutory", "Your eSEND account was paused because it was not used for 90 days. Ask your administrator to turn it back on.", "/login");
    await notify(admins.filter((a) => a.id !== u.id).map((a) => a.id), "statutory", `${u.name}'s account was paused after ${DORMANT_DAYS} days without use`, "/app/staff");
    await writeAudit({ tenantId: u.organisationId, actorId: null, actorRole: null, action: "ACCOUNT_SUSPENDED_DORMANT", entityType: "User", entityId: u.id });
  }
  return dormant.length;
}

export async function reactivateAccount(actor: SessionUser, targetId: string) {
  const { requireCanAdministerUser } = await import("./authz");
  const target = await requireCanAdministerUser(actor, targetId);
  if (!target.suspendedAt) throw new AuthzError("NOT_SUSPENDED", 409);
  // A fresh 90 days from now, so the account is not paused again tonight.
  await prisma.user.update({ where: { id: target.id }, data: { suspendedAt: null, suspendedReason: null, lastLoginAt: new Date() } });
  await writeAudit({ tenantId: target.organisationId, actorId: actor.id, actorRole: actor.role, action: "ACCOUNT_REACTIVATED", entityType: "User", entityId: target.id });
}

/* ---------------- Q12: break-glass access ---------------- */

export const SAFEGUARDING_HOURS = 24;
export const SUPPORT_HOURS = 4;

export async function activeBreakGlass(userId: string, pupilId: string, now = new Date()) {
  const rows = await prisma.breakGlassAccess.findMany({ where: { userId, pupilId, endedAt: null } });
  return rows.find((r) => r.startsAt && r.endsAt && r.startsAt <= now && r.endsAt > now) ?? null;
}

/** A named LA manager opens urgent safeguarding access to a child by UPN and date of birth. */
export async function openSafeguardingAccess(user: SessionUser, upn: string, dob: string, reason: string, hours = SAFEGUARDING_HOURS) {
  if (user.role !== "LA_ADMIN") throw new AuthzError("FORBIDDEN", 403);
  if (reason.trim().length < 20) throw new AuthzError("REASON_TOO_SHORT", 400);
  const day = new Date(dob);
  if (Number.isNaN(day.getTime()) || !upn.trim()) throw new AuthzError("PUPIL_DETAILS_REQUIRED", 400);
  const matches = (await prisma.pupil.findMany({ where: { upn: upn.trim().toUpperCase() } })).filter((p) => p.dateOfBirth.toISOString().slice(0, 10) === day.toISOString().slice(0, 10));
  if (matches.length !== 1) throw new AuthzError("PUPIL_NOT_FOUND", 404);
  const pupil = matches[0];
  const now = new Date();
  const g = await prisma.breakGlassAccess.create({
    data: {
      pupilId: pupil.id,
      tenantId: pupil.tenantId,
      userId: user.id,
      kind: "SAFEGUARDING",
      requestedAt: now,
      reason: reason.trim().slice(0, 1000),
      startsAt: now,
      endsAt: new Date(now.getTime() + Math.min(Math.max(hours, 1), SAFEGUARDING_HOURS) * 3600_000),
      reviewDueAt: addWorkingDays(now, 2),
    },
  });
  const dpos = await usersIn(pupil.tenantId, ["DPO", "HEADTEACHER"]);
  const otherAdmins = (await usersIn(user.organisationId, ["LA_ADMIN"])).filter((a) => a.id !== user.id);
  await notify([...dpos, ...otherAdmins].map((x) => x.id), "safeguarding", "Emergency access to a child's record was opened. Please review it within 2 working days.", "/app/dpo");
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "BREAK_GLASS_OPENED", entityType: "Pupil", entityId: pupil.id, after: { grantId: g.id, endsAt: g.endsAt } });
  return { grant: g, pupilId: pupil.id };
}

/** Supplier support asks a school for time-limited access to one child's record. */
export async function requestSupportAccess(user: SessionUser, pupilId: string, reason: string) {
  if (user.role !== "SYSTEM_ADMIN") throw new AuthzError("FORBIDDEN", 403);
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) throw new AuthzError("NOT_FOUND", 404);
  if (reason.trim().length < 10) throw new AuthzError("REASON_TOO_SHORT", 400);
  const g = await prisma.breakGlassAccess.create({ data: { pupilId, tenantId: pupil.tenantId, userId: user.id, kind: "SUPPORT", requestedAt: new Date(), reason: reason.trim().slice(0, 1000) } });
  const approvers = await usersIn(pupil.tenantId, ["HEADTEACHER", "DPO"]);
  await notify(approvers.map((a) => a.id), "statutory", "eSEND support asked for access to a child's record. Approve or refuse it.", "/app/dpo");
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "SUPPORT_ACCESS_REQUESTED", entityType: "BreakGlassAccess", entityId: g.id });
  return g;
}

export async function decideSupportAccess(user: SessionUser, id: string, approve: boolean) {
  const g = await prisma.breakGlassAccess.findUnique({ where: { id } });
  if (!g || g.kind !== "SUPPORT") throw new AuthzError("NOT_FOUND", 404);
  if (!["HEADTEACHER", "DPO"].includes(user.role) || user.organisationId !== g.tenantId) throw new AuthzError("FORBIDDEN", 403);
  if (g.startsAt || g.endedAt) throw new AuthzError("ALREADY_DECIDED", 409);
  const now = new Date();
  const updated = await prisma.breakGlassAccess.update({
    where: { id },
    data: approve ? { approvedById: user.id, startsAt: now, endsAt: new Date(now.getTime() + SUPPORT_HOURS * 3600_000) } : { approvedById: user.id, endedAt: now },
  });
  const dpos = await usersIn(g.tenantId, ["DPO"]);
  await notify([g.userId, ...dpos.map((d) => d.id)], "statutory", approve ? `Support access approved for ${SUPPORT_HOURS} hours` : "Support access refused", "/app/dpo");
  await writeAudit({ tenantId: g.tenantId, actorId: user.id, actorRole: user.role, action: approve ? "SUPPORT_ACCESS_APPROVED" : "SUPPORT_ACCESS_REFUSED", entityType: "BreakGlassAccess", entityId: id });
  return updated;
}

/** The school's DPO (or another LA manager for council access) reviews what was done. */
export async function reviewBreakGlass(user: SessionUser, id: string, note: string) {
  const g = await prisma.breakGlassAccess.findUnique({ where: { id } });
  if (!g) throw new AuthzError("NOT_FOUND", 404);
  const opener = await prisma.user.findUnique({ where: { id: g.userId } });
  const schoolSide = ["DPO", "HEADTEACHER"].includes(user.role) && user.organisationId === g.tenantId;
  const laSide = user.role === "LA_ADMIN" && user.id !== g.userId && !!opener && opener.organisationId === user.organisationId;
  if (!schoolSide && !laSide) throw new AuthzError("FORBIDDEN", 403);
  if (!note.trim()) throw new AuthzError("NOTE_REQUIRED", 400);
  const views = await prisma.auditEvent.count({ where: { actorId: g.userId, entityId: g.pupilId, createdAt: { gte: g.startsAt ?? g.requestedAt } } });
  const updated = await prisma.breakGlassAccess.update({ where: { id }, data: { reviewedAt: new Date(), reviewedById: user.id, reviewNote: note.slice(0, 2000) } });
  await writeAudit({ tenantId: g.tenantId, actorId: user.id, actorRole: user.role, action: "BREAK_GLASS_REVIEWED", entityType: "BreakGlassAccess", entityId: id, after: { actionsDuring: views } });
  return updated;
}

export async function breakGlassForReview(user: SessionUser) {
  if (["DPO", "HEADTEACHER"].includes(user.role) && user.organisationId) {
    return prisma.breakGlassAccess.findMany({ where: { tenantId: user.organisationId } });
  }
  if (user.role === "LA_ADMIN" && user.organisationId) {
    const admins = await prisma.user.findMany({ where: { organisationId: user.organisationId } });
    return prisma.breakGlassAccess.findMany({ where: { userId: { in: admins.map((a) => a.id) } } });
  }
  if (user.role === "SYSTEM_ADMIN") return prisma.breakGlassAccess.findMany({ where: { userId: user.id } });
  throw new AuthzError("FORBIDDEN", 403);
}

/* ---------------- Q14: bulk export needs a second approver ---------------- */

export const EXPORT_APPROVAL_DAYS = 7;

export async function requestExport(user: SessionUser, kind: string, reason: string) {
  if (!user.organisationId || !["HEADTEACHER", "DPO"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
  if (!reason.trim()) throw new AuthzError("REASON_REQUIRED", 400);
  const r = await prisma.exportApproval.create({ data: { tenantId: user.organisationId, kind, requestedById: user.id, reason: reason.trim().slice(0, 500), status: "PENDING", createdAt: new Date() } });
  const others = (await usersIn(user.organisationId, ["HEADTEACHER", "DPO"])).filter((x) => x.id !== user.id);
  await notify(others.map((o) => o.id), "statutory", "A bulk export is waiting for your approval", "/app/dpo");
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "EXPORT_APPROVAL_REQUESTED", entityType: "ExportApproval", entityId: r.id, after: { kind } });
  return r;
}

export async function decideExport(user: SessionUser, id: string, approve: boolean) {
  const r = await prisma.exportApproval.findUnique({ where: { id } });
  if (!r || r.tenantId !== user.organisationId || !["HEADTEACHER", "DPO"].includes(user.role)) throw new AuthzError("NOT_FOUND", 404);
  if (r.requestedById === user.id) throw new AuthzError("SECOND_PERSON_REQUIRED", 403);
  if (r.status !== "PENDING") throw new AuthzError("ALREADY_DECIDED", 409);
  const updated = await prisma.exportApproval.update({ where: { id }, data: { status: approve ? "APPROVED" : "REFUSED", decidedById: user.id, decidedAt: new Date() } });
  await notify([r.requestedById], "statutory", approve ? "Your bulk export was approved. Download it within 7 days." : "Your bulk export was refused", "/app/dpo");
  await writeAudit({ tenantId: r.tenantId, actorId: user.id, actorRole: user.role, action: approve ? "EXPORT_APPROVED" : "EXPORT_REFUSED", entityType: "ExportApproval", entityId: id });
  return updated;
}

/** Spend one approved export; refuse when there is none. */
export async function spendApprovedExport(user: SessionUser, kind: string, now = new Date()) {
  const rows = await prisma.exportApproval.findMany({ where: { tenantId: user.organisationId ?? "", requestedById: user.id, kind, status: "APPROVED" } });
  const ok = rows.find((r) => r.decidedAt && now.getTime() - r.decidedAt.getTime() <= EXPORT_APPROVAL_DAYS * DAY);
  if (!ok) throw new AuthzError("EXPORT_NEEDS_APPROVAL", 409);
  await prisma.exportApproval.update({ where: { id: ok.id }, data: { status: "USED", usedAt: now } });
  return ok;
}

/* ---------------- Q17: data protection complaints ---------------- */

export const COMPLAINT_ACK_DAYS = 30;

export async function raiseComplaint(user: SessionUser, tenantId: string, pupilId: string | null, body: string) {
  const c = await prisma.dataComplaint.create({ data: { tenantId, pupilId, raisedById: user.id, body, status: "RECEIVED", createdAt: new Date(), ackDueAt: addDays(new Date(), COMPLAINT_ACK_DAYS) } });
  const dpos = await usersIn(tenantId, ["DPO"]);
  const fallback = dpos.length ? dpos : await usersIn(tenantId, ["HEADTEACHER"]);
  await notify(fallback.map((d) => d.id), "statutory", "A data protection complaint was received. Acknowledge it within 30 days.", "/app/dpo");
  await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "DP_COMPLAINT_RECEIVED", entityType: "DataComplaint", entityId: c.id });
  return c;
}

export async function handleComplaint(user: SessionUser, id: string, step: "acknowledge" | "respond" | "close", outcome?: string) {
  const c = await prisma.dataComplaint.findUnique({ where: { id } });
  if (!c || !["DPO", "HEADTEACHER"].includes(user.role) || user.organisationId !== c.tenantId) throw new AuthzError("NOT_FOUND", 404);
  const now = new Date();
  const data =
    step === "acknowledge"
      ? { status: "ACKNOWLEDGED", acknowledgedAt: now, handledById: user.id }
      : step === "respond"
        ? { status: "RESPONDED", respondedAt: now, outcome: (outcome ?? "").trim().slice(0, 5000), handledById: user.id, acknowledgedAt: c.acknowledgedAt ?? now }
        : { status: "CLOSED", handledById: user.id };
  if (step === "respond" && !data.outcome) throw new AuthzError("OUTCOME_REQUIRED", 400);
  const updated = await prisma.dataComplaint.update({ where: { id }, data });
  await notify([c.raisedById], "decision", step === "acknowledge" ? "Your data protection complaint has been received and is being looked into" : step === "respond" ? "There is a response to your data protection complaint" : "Your data protection complaint is closed", "/app/privacy");
  await writeAudit({ tenantId: c.tenantId, actorId: user.id, actorRole: user.role, action: `DP_COMPLAINT_${updated.status}`, entityType: "DataComplaint", entityId: id });
  return updated;
}

/* ---------------- Q20: anomaly alerts ---------------- */

export const ANOMALY = { distinctPupilsPerDay: 40, outOfHoursViews: 15, failedSignInsPerDay: 10, refusedRecordsPerDay: 5 };

const ukHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(d));

/** Nightly: unusual patterns in the last 24 hours, sent to the DPO of the person's organisation. */
export async function anomalyAlerts(now = new Date()) {
  const since = new Date(now.getTime() - DAY);
  const views = await prisma.auditEvent.findMany({ where: { action: "PUPIL_RECORD_VIEWED", createdAt: { gte: since } } });
  const fails = await prisma.auditEvent.findMany({ where: { action: { in: ["AUTH_LOGIN_FAILED", "AUTH_LOCKOUT"] }, createdAt: { gte: since } } });
  const byActor = new Map<string, typeof views>();
  for (const v of views) if (v.actorId) byActor.set(v.actorId, [...(byActor.get(v.actorId) ?? []), v]);
  const found: { userId: string; kind: string; detail: string }[] = [];
  for (const [actorId, list] of byActor) {
    const pupils = new Set(list.map((v) => v.entityId)).size;
    if (pupils >= ANOMALY.distinctPupilsPerDay) found.push({ userId: actorId, kind: "BULK_VIEWING", detail: `${pupils} different children's records in a day` });
    const night = list.filter((v) => {
      const h = ukHour(v.createdAt);
      return h >= 22 || h < 6;
    }).length;
    if (night >= ANOMALY.outOfHoursViews) found.push({ userId: actorId, kind: "OUT_OF_HOURS", detail: `${night} records opened between 10pm and 6am` });
  }
  const failBy = new Map<string, number>();
  for (const f of fails) if (f.entityId) failBy.set(f.entityId, (failBy.get(f.entityId) ?? 0) + 1);
  for (const [userId, n] of failBy) if (n >= ANOMALY.failedSignInsPerDay) found.push({ userId, kind: "REPEATED_REFUSALS", detail: `${n} failed sign-ins` });
  // Article 32: repeated attempts to open records the person has no access to.
  const refused = await prisma.auditEvent.findMany({ where: { action: "PUPIL_ACCESS_REFUSED", createdAt: { gte: since } } });
  const refusedBy = new Map<string, Set<string>>();
  for (const r of refused) if (r.actorId && r.entityId) refusedBy.set(r.actorId, (refusedBy.get(r.actorId) ?? new Set()).add(r.entityId));
  for (const [userId, set] of refusedBy) if (set.size >= ANOMALY.refusedRecordsPerDay) found.push({ userId, kind: "REFUSED_RECORDS", detail: `${set.size} attempts to open children's records they have no access to` });

  let sent = 0;
  for (const f of found) {
    const already = await prisma.auditEvent.findFirst({ where: { action: "ANOMALY_ALERTED", entityId: f.userId, createdAt: { gte: since } } });
    if (already) continue;
    const u = await prisma.user.findUnique({ where: { id: f.userId } });
    const dpos = u?.organisationId ? await usersIn(u.organisationId, u.role === "LA_USER" || u.role === "LA_ADMIN" ? ["LA_ADMIN"] : ["DPO"]) : await prisma.user.findMany({ where: { role: "SYSTEM_ADMIN", accessRevokedAt: null } });
    await notify(dpos.filter((d) => d.id !== f.userId).map((d) => d.id), "safeguarding", `Unusual activity: ${u?.name ?? "an account"} (${roleLabel(u?.role)}), ${f.detail}`, "/app/dpo");
    await writeAudit({ tenantId: u?.organisationId ?? null, actorId: null, actorRole: null, action: "ANOMALY_ALERTED", entityType: "User", entityId: f.userId, after: { kind: f.kind, detail: f.detail } });
    sent++;
  }
  return sent;
}

export { SCHOOL_LEADS };
