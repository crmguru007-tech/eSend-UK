import type { Concern, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { notify } from "./notify";
import { queueEmail } from "./mail";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { viewerFor } from "./sensitivity-server";

/**
 * Epic R (R3 to R8). Keeping Children Safe in Education (the school's designated safeguarding lead, and
 * allegations about adults going to the LADO), Working Together to Safeguard Children, and the information
 * sharing duty in the Children Act 2004 s16LA (inserted by the Children's Wellbeing and Schools Act 2026).
 */

/* ---------------- R3: hold a record (or a case) from a named person ---------------- */

export const HOLD_TYPES = ["observation", "report", "delivery", "comment", "attachment", "concern", "CASE"] as const;

async function mayHold(user: SessionUser, pupil: { id: string; tenantId: string }) {
  if (["LA_USER", "LA_ADMIN"].includes(user.role)) {
    const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
    // A cleared council user: the LA admin, or an officer assigned to the child.
    const assigned = await prisma.pupilAssignment.findFirst({ where: { pupilId: pupil.id, userId: user.id, active: true } });
    return !!school?.laId && school.laId === user.organisationId && (user.role === "LA_ADMIN" || !!assigned);
  }
  return user.organisationId === pupil.tenantId && (await viewerFor(user)).isDsl === true;
}

export async function placeHold(user: SessionUser, pupilId: string, input: { entityType: string; entityId?: string | null; hiddenFromUserId: string; reason: string }) {
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) throw new AuthzError("NOT_FOUND", 404);
  if (!(await mayHold(user, pupil))) throw new AuthzError("FORBIDDEN", 403);
  if (!(HOLD_TYPES as readonly string[]).includes(input.entityType)) throw new AuthzError("INVALID_TYPE", 400);
  if (!input.reason.trim()) throw new AuthzError("REASON_REQUIRED", 400);
  const target = await prisma.user.findUnique({ where: { id: input.hiddenFromUserId } });
  if (!target || target.id === user.id || target.role === "SYSTEM_ADMIN") throw new AuthzError("INVALID_PERSON", 400);
  if (input.entityType === "CASE") {
    // A whole-case hold is an access block (A4): same refusal as any other, so it is never revealed.
    const existing = await prisma.accessBlock.findFirst({ where: { pupilId, blockedUserId: target.id } });
    if (!existing) await prisma.accessBlock.create({ data: { pupilId, blockedUserId: target.id, reasonInternal: `Safeguarding hold: ${input.reason}`.slice(0, 1000), createdById: user.id, createdAt: new Date() } });
    await prisma.pupilAssignment.updateMany({ where: { pupilId, userId: target.id }, data: { active: false } });
  }
  const hold = await prisma.recordHold.create({
    data: { pupilId, tenantId: pupil.tenantId, entityType: input.entityType, entityId: input.entityType === "CASE" ? null : String(input.entityId || ""), hiddenFromUserId: target.id, reason: input.reason.slice(0, 1000), createdById: user.id, createdAt: new Date() },
  });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "SAFEGUARDING_HOLD_PLACED", entityType: "RecordHold", entityId: hold.id, after: { entityType: input.entityType } });
  return hold;
}

export async function liftHold(user: SessionUser, holdId: string) {
  const hold = await prisma.recordHold.findUnique({ where: { id: holdId } });
  if (!hold || hold.liftedAt) throw new AuthzError("NOT_FOUND", 404);
  if (!(await mayHold(user, { id: hold.pupilId, tenantId: hold.tenantId }))) throw new AuthzError("FORBIDDEN", 403);
  await prisma.recordHold.update({ where: { id: hold.id }, data: { liftedAt: new Date(), liftedById: user.id } });
  if (hold.entityType === "CASE") {
    const block = await prisma.accessBlock.findFirst({ where: { pupilId: hold.pupilId, blockedUserId: hold.hiddenFromUserId } });
    if (block) await prisma.accessBlock.delete({ where: { id: block.id } });
  }
  await writeAudit({ tenantId: hold.tenantId, actorId: user.id, actorRole: user.role, action: "SAFEGUARDING_HOLD_LIFTED", entityType: "RecordHold", entityId: hold.id });
}

/** Records held from this person on this child, as "type:id" keys. Empty for everyone else. */
export async function heldFrom(userId: string, pupilId: string) {
  const rows = await prisma.recordHold.findMany({ where: { pupilId, hiddenFromUserId: userId, liftedAt: null } });
  return new Set(rows.filter((r) => r.entityId).map((r) => `${r.entityType}:${r.entityId}`));
}

export async function holdsFor(user: SessionUser, pupilId: string) {
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil || !(await mayHold(user, pupil))) throw new AuthzError("FORBIDDEN", 403);
  return prisma.recordHold.findMany({ where: { pupilId, liftedAt: null } });
}

/* ---------------- R4: concerns about an adult go to the LADO ---------------- */

export const LADO_SETTING = "ladoEmail";

export async function ladoEmail(laId: string | null | undefined) {
  if (!laId) return null;
  const row = await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: laId, key: LADO_SETTING } } });
  return row?.value || null;
}

/**
 * An allegation about an adult working with the child. 360 feedback (video 10): nothing leaves the school
 * automatically. The headteacher (the employer's lead) is told, unless the concern is about them, in which
 * case it is held back from every headteacher and only the DSL has it. The DSL or headteacher then refers it
 * to the LADO and records that referral (with its date and reference) in the safeguarding notification log.
 * The LADO's address, if the council gave one, is shown to them to make that easy.
 */
export async function routeAboutAdult(concern: Concern, aboutHeadteacher: boolean) {
  const school = await prisma.organisation.findUnique({ where: { id: concern.tenantId } });
  const heads = aboutHeadteacher ? [] : await prisma.user.findMany({ where: { organisationId: concern.tenantId, role: "HEADTEACHER", accessRevokedAt: null } });
  if (aboutHeadteacher) {
    // Hide the concern from every headteacher at the school.
    const all = await prisma.user.findMany({ where: { organisationId: concern.tenantId, role: "HEADTEACHER" } });
    for (const h of all.filter((x) => x.id !== concern.raisedById))
      await prisma.recordHold.create({ data: { pupilId: concern.pupilId, tenantId: concern.tenantId, entityType: "concern", entityId: concern.id, hiddenFromUserId: h.id, reason: "Concern about the headteacher (KCSIE Part 4)", createdById: concern.raisedById, createdAt: new Date() } });
  }
  await notify(heads.map((h) => h.id).filter((id) => id !== concern.raisedById), "safeguarding", "Urgent: a concern about an adult working with a child", `/app/pupils/${concern.pupilId}`);
  const lado = await ladoEmail(school?.laId);
  const before = (concern.routingJson ?? {}) as Record<string, unknown>;
  const routing = { ...before, aboutAdult: true, aboutHeadteacher, employerLead: heads.map((h) => h.id), ladoReferralNeeded: true, ladoContactKnown: Boolean(lado) };
  await prisma.concern.update({ where: { id: concern.id }, data: { routingJson: routing as unknown as Prisma.InputJsonValue } });
  await writeAudit({ tenantId: concern.tenantId, actorId: concern.raisedById, action: "ABOUT_ADULT_ROUTED", entityType: "Concern", entityId: concern.id, after: { aboutHeadteacher, ladoReferralNeeded: true } });
  return routing;
}

/* ---------------- R6: looked-after and child protection flags ---------------- */

export const STATUS_FLAGS = {
  lookedAfter: "Looked after (in care)",
  childProtectionPlan: "Child protection plan",
  previouslyLookedAfter: "Previously looked after (adopted, special guardianship or child arrangements order)",
  careLeaver: "Care leaver",
} as const;
export type StatusFlag = keyof typeof STATUS_FLAGS;
export const VIRTUAL_SCHOOL_SETTING = "virtualSchoolEmail";

export async function mayManageFlags(user: SessionUser, pupil: { id: string; tenantId: string }) {
  if (["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId) return true;
  if (user.organisationId === pupil.tenantId && (await viewerFor(user)).isDsl) return true;
  if (["LA_USER", "LA_ADMIN"].includes(user.role)) {
    const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
    return !!school?.laId && school.laId === user.organisationId;
  }
  return false;
}

/** Sets the flags. Looked-after and previously looked-after children: the Virtual School Head is told. */
export async function setStatusFlags(user: SessionUser, pupilId: string, flags: Partial<Record<StatusFlag, boolean>>) {
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) throw new AuthzError("NOT_FOUND", 404);
  if (!(await mayManageFlags(user, pupil))) throw new AuthzError("FORBIDDEN", 403);
  const data: Record<string, boolean> = {};
  for (const k of Object.keys(STATUS_FLAGS) as StatusFlag[]) if (typeof flags[k] === "boolean") data[k] = flags[k]!;
  if (!Object.keys(data).length) throw new AuthzError("NOTHING_TO_SET", 400);
  const before = { lookedAfter: pupil.lookedAfter, childProtectionPlan: pupil.childProtectionPlan, previouslyLookedAfter: pupil.previouslyLookedAfter, careLeaver: pupil.careLeaver };
  const updated = await prisma.pupil.update({ where: { id: pupilId }, data: { ...data, statusFlagsUpdatedAt: new Date(), statusFlagsUpdatedById: user.id } });
  const newlyVsh = (data.lookedAfter && !before.lookedAfter) || (data.previouslyLookedAfter && !before.previouslyLookedAfter);
  let vshEmailed = false;
  if (newlyVsh) {
    const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
    const row = school?.laId ? await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: school.laId, key: VIRTUAL_SCHOOL_SETTING } } }) : null;
    if (row?.value) vshEmailed = Boolean(await queueEmail({ toEmail: row.value, template: "virtualSchool", link: "/login" }));
  }
  // The flags themselves are audited without the values, so the log does not reveal them to its readers.
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "PUPIL_STATUS_FLAGS_SET", entityType: "Pupil", entityId: pupil.id, after: { changed: Object.keys(data), vshEmailed } });
  return { flags: { lookedAfter: updated.lookedAfter, childProtectionPlan: updated.childProtectionPlan, previouslyLookedAfter: updated.previouslyLookedAfter, careLeaver: updated.careLeaver }, vshEmailed };
}

/* ---------------- R7: safeguarding sharing log ---------------- */

export const LAWFUL_BASES = {
  CONSENT: "Consent",
  INFO_SHARING_DUTY: "Children Act 2004 s16LA (information sharing duty)",
  SAFEGUARDING_DPA: "Safeguarding of children (Data Protection Act 2018, Schedule 1, paragraph 18)",
  S47_ENQUIRY: "Children Act 1989 s47 enquiry",
  COURT_ORDER: "Court order",
  OTHER: "Other (explained in the reason)",
} as const;

export async function recordShare(user: SessionUser, pupilId: string, input: { concernId?: string | null; sharedWith: string; what: string; decision: "SHARED" | "NOT_SHARED"; reason: string; lawfulBasis: string }) {
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) throw new AuthzError("NOT_FOUND", 404);
  const dsl = user.organisationId === pupil.tenantId && (await viewerFor(user)).isDsl;
  if (!dsl && !(await mayHold(user, pupil))) throw new AuthzError("FORBIDDEN", 403);
  if (!(input.lawfulBasis in LAWFUL_BASES)) throw new AuthzError("LAWFUL_BASIS_REQUIRED", 400);
  if (!input.sharedWith.trim() || !input.what.trim() || !input.reason.trim()) throw new AuthzError("DETAILS_REQUIRED", 400);
  const row = await prisma.safeguardingShare.create({
    data: { pupilId, tenantId: pupil.tenantId, concernId: input.concernId || null, sharedWith: input.sharedWith.slice(0, 300), what: input.what.slice(0, 1000), decision: input.decision === "NOT_SHARED" ? "NOT_SHARED" : "SHARED", reason: input.reason.slice(0, 2000), lawfulBasis: input.lawfulBasis, decidedById: user.id, decidedAt: new Date() },
  });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "SAFEGUARDING_SHARE_RECORDED", entityType: "SafeguardingShare", entityId: row.id, after: { decision: row.decision, lawfulBasis: row.lawfulBasis } });
  return row;
}

export async function sharesFor(user: SessionUser, pupilId: string) {
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) throw new AuthzError("NOT_FOUND", 404);
  const dsl = user.organisationId === pupil.tenantId && (await viewerFor(user)).isDsl;
  if (!dsl && !(await mayHold(user, pupil))) throw new AuthzError("FORBIDDEN", 403);
  return prisma.safeguardingShare.findMany({ where: { pupilId } });
}

/* ---------------- R8: safer recruitment confirmation ---------------- */

export async function confirmSaferRecruitment(user: SessionUser, staffId: string, confirmed: boolean, regulatedActivity?: boolean) {
  if (user.role !== "HEADTEACHER" || !user.organisationId) throw new AuthzError("FORBIDDEN", 403);
  const staff = await prisma.user.findUnique({ where: { id: staffId } });
  if (!staff || staff.organisationId !== user.organisationId) throw new AuthzError("NOT_FOUND", 404);
  const updated = await prisma.user.update({
    where: { id: staff.id },
    data: {
      ...(typeof regulatedActivity === "boolean" ? { regulatedActivity } : {}),
      saferRecruitmentConfirmedAt: confirmed ? new Date() : null,
      saferRecruitmentConfirmedById: confirmed ? user.id : null,
    },
  });
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: confirmed ? "SAFER_RECRUITMENT_CONFIRMED" : "SAFER_RECRUITMENT_CLEARED", entityType: "User", entityId: staff.id });
  return { id: updated.id, saferRecruitmentConfirmedAt: updated.saferRecruitmentConfirmedAt, regulatedActivity: updated.regulatedActivity };
}
