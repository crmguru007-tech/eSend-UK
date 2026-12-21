import type { Role } from "@prisma/client";
import { endOfDay, startOfDay } from "date-fns";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError, PROFESSIONAL_ROLES } from "./authz";
import { createPasswordSetToken, unusablePasswordHash } from "./invites";

/** School roles that only a headteacher or school admin may hand out. */
const SENIOR_ROLES: Role[] = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN", "DPO"];
/** Roles a school can invite. LA roles (and so the plan-amend right) can never be granted by a school (A1). */
export const SCHOOL_INVITABLE: Role[] = ["TA", "TEACHER", ...SENIOR_ROLES, ...PROFESSIONAL_ROLES];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** An active, non-family account at the actor's own school (the actor included), e.g. to cover or take over work. */
export async function requireColleague(actor: SessionUser, userId: string) {
  const person = typeof userId === "string" && userId ? await prisma.user.findUnique({ where: { id: userId } }) : null;
  if (!person || !actor.organisationId || person.organisationId !== actor.organisationId) throw new AuthzError("INVALID_COLLEAGUE", 400);
  if (person.accessRevokedAt || person.role === "PARENT" || person.role === "PUPIL") throw new AuthzError("INVALID_COLLEAGUE", 400);
  return person;
}

export function mayInvite(actor: Role, role: Role) {
  if (!SCHOOL_INVITABLE.includes(role)) return false;
  if (SENIOR_ROLES.includes(role)) return actor === "HEADTEACHER" || actor === "SCHOOL_ADMIN";
  return ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(actor);
}

export type StaffRow = { name: string; email: string; role: string };
export type RowError = { row: number; field: string; message: string };

/** Check staff rows before anything is created (M3). Row numbers are as in the spreadsheet (header = 1). */
export async function validateStaffRows(actor: SessionUser, rows: StaffRow[]): Promise<RowError[]> {
  const errors: RowError[] = [];
  const seen = new Map<string, number>();
  const emails = rows.map((r) => (r.email || "").trim().toLowerCase()).filter(Boolean);
  const existing = new Set(
    emails.length ? (await prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true } })).map((u) => u.email) : []
  );
  rows.forEach((r, i) => {
    const row = i + 2;
    const email = (r.email || "").trim().toLowerCase();
    const role = (r.role || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (!(r.name || "").trim()) errors.push({ row, field: "name", message: "Name is required" });
    if (!EMAIL.test(email)) errors.push({ row, field: "email", message: "Not a valid email address" });
    else if (existing.has(email)) errors.push({ row, field: "email", message: "Someone already has an account with this email" });
    else if (seen.has(email)) errors.push({ row, field: "email", message: `Same email as row ${seen.get(email)}` });
    if (email) seen.set(email, row);
    if (!SCHOOL_INVITABLE.includes(role as Role)) errors.push({ row, field: "role", message: `Unknown or not allowed role "${r.role}"` });
    else if (!mayInvite(actor.role, role as Role)) errors.push({ row, field: "role", message: `You cannot invite a ${role.toLowerCase()}` });
  });
  return errors;
}

/** Create invited accounts for the actor's school. The person sets their own password and MFA from the link. */
export async function inviteStaff(actor: SessionUser, rows: StaffRow[]) {
  if (!actor.organisationId) throw new AuthzError("NO_TENANT", 400);
  const errors = await validateStaffRows(actor, rows);
  if (errors.length) return { errors, invites: [] };
  const invites: { userId: string; name: string; email: string; url: string }[] = [];
  for (const r of rows) {
    const role = r.role.trim().toUpperCase().replace(/[\s-]+/g, "_") as Role;
    const user = await prisma.user.create({
      data: {
        email: r.email.trim().toLowerCase(),
        name: r.name.trim().slice(0, 120),
        role,
        organisationId: actor.organisationId,
        passwordHash: await unusablePasswordHash(),
        passwordSetRequired: true,
        mfaEnabled: true,
        identityPool: "professional",
      },
    });
    const invite = await createPasswordSetToken({ userId: user.id, createdById: actor.id });
    invites.push({ userId: user.id, name: user.name, email: user.email, url: invite.url });
    await writeAudit({ tenantId: actor.organisationId, actorId: actor.id, actorRole: actor.role, action: "STAFF_INVITED", entityType: "User", entityId: user.id, after: { role } });
  }
  return { errors: [], invites };
}

/** People whose work `userId` is covering right now (C8). */
export async function coveredUserIds(userId: string, now = new Date()) {
  const rows = await prisma.coverArrangement.findMany({
    where: { coverUserId: userId, endedAt: null, startsAt: { lte: now }, endsAt: { gte: now } },
    select: { absentUserId: true },
  });
  return rows.map((r) => r.absentUserId);
}

/**
 * Temporary cover (C8): `coverUserId` delivers and records `absentUserId`'s provision until `until`.
 * They are assigned to the absent person's pupils for the period; those assignments are removed when it ends.
 */
export async function startCover(actor: SessionUser, absentUserId: string, coverUserId: string, from: Date, until: Date) {
  if (absentUserId === coverUserId) throw new AuthzError("SAME_PERSON", 400);
  if (until < from) throw new AuthzError("INVALID_DATES", 400);
  const items = await prisma.provisionItem.findMany({ where: { assigneeUserId: absentUserId, tenantId: actor.organisationId ?? "" } });
  const pupilIds = [...new Set(items.map((i) => i.pupilId))];
  const added: string[] = [];
  for (const pupilId of pupilIds) {
    const existing = await prisma.pupilAssignment.findFirst({ where: { pupilId, userId: coverUserId } });
    if (existing?.active) continue;
    const a = existing
      ? await prisma.pupilAssignment.update({ where: { id: existing.id }, data: { active: true } })
      : await prisma.pupilAssignment.create({ data: { pupilId, userId: coverUserId, active: true } });
    added.push(a.id);
  }
  const cover = await prisma.coverArrangement.create({
    data: {
      tenantId: actor.organisationId!,
      absentUserId,
      coverUserId,
      startsAt: startOfDay(from),
      endsAt: endOfDay(until),
      addedAssignmentIds: added,
      createdById: actor.id,
    },
  });
  await writeAudit({ tenantId: actor.organisationId, actorId: actor.id, actorRole: actor.role, action: "COVER_STARTED", entityType: "CoverArrangement", entityId: cover.id, after: { absentUserId, coverUserId, until, pupils: pupilIds.length } });
  return { cover, pupils: pupilIds.length, items: items.length };
}

export async function endCover(coverId: string, actorId: string | null, now = new Date()) {
  const cover = await prisma.coverArrangement.findUnique({ where: { id: coverId } });
  if (!cover || cover.endedAt) return null;
  const ids = (cover.addedAssignmentIds as string[] | null) ?? [];
  if (ids.length) await prisma.pupilAssignment.updateMany({ where: { id: { in: ids } }, data: { active: false } });
  await prisma.coverArrangement.update({ where: { id: cover.id }, data: { endedAt: now } });
  await writeAudit({ tenantId: cover.tenantId, actorId: actorId ?? undefined, action: "COVER_ENDED", entityType: "CoverArrangement", entityId: cover.id });
  return cover;
}

/** Nightly: end cover arrangements whose last day has passed. */
export async function endExpiredCovers(now = new Date()) {
  const due = await prisma.coverArrangement.findMany({ where: { endedAt: null, endsAt: { lt: now } } });
  for (const c of due) await endCover(c.id, null, now);
  return due.length;
}

/**
 * A leaver's work moves to someone else for good (C8): their provision items and pupil assignments
 * transfer, and their access can be revoked at the same time.
 */
export async function reassignWork(actor: SessionUser, fromUserId: string, toUserId: string) {
  const items = await prisma.provisionItem.findMany({ where: { assigneeUserId: fromUserId, tenantId: actor.organisationId ?? "" } });
  if (items.length) {
    await prisma.provisionItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { assigneeUserId: toUserId, staffingFlagAt: null, staffingFlagReason: null } });
  }
  const assignments = await prisma.pupilAssignment.findMany({ where: { userId: fromUserId, active: true } });
  const schoolPupils = new Set(
    (await prisma.pupil.findMany({ where: { id: { in: assignments.map((a) => a.pupilId) }, tenantId: actor.organisationId ?? "" }, select: { id: true } })).map((p) => p.id)
  );
  let moved = 0;
  for (const a of assignments.filter((x) => schoolPupils.has(x.pupilId))) {
    await prisma.pupilAssignment.upsert({
      where: { pupilId_userId: { pupilId: a.pupilId, userId: toUserId } },
      create: { pupilId: a.pupilId, userId: toUserId, active: true },
      update: { active: true },
    });
    await prisma.pupilAssignment.update({ where: { id: a.id }, data: { active: false } });
    moved++;
  }
  await writeAudit({ tenantId: actor.organisationId, actorId: actor.id, actorRole: actor.role, action: "WORK_REASSIGNED", entityType: "User", entityId: fromUserId, after: { toUserId, items: items.length, pupils: moved } });
  return { items: items.length, pupils: moved };
}
