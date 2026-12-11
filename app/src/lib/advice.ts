import type { Prisma, Pupil, Role, SecureLink } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { isParentPool } from "./rbac";
import { ageYears, displayName } from "./pupils";
import { writeAudit } from "./audit";
import { notify } from "./notify";
import { cleanText } from "./input";
import { queueEmail } from "./mail";
import { councilModeForPupil, gatewayFor } from "./council";
import { caseFor, linkedFamily } from "./requests";
import { createSecureLink } from "./secure-link";
import { addWorkingDays } from "./request-rules";
import { ADVICE_LABELS, ADVICE_TYPES, OUTCOME_TAGS, SERVICE_FOR, adviceDue, adviceSections, dueReminder, requiredAdvice, type AdviceType } from "./advice-rules";

/**
 * Epic U: advice for an EHC needs assessment.
 *  - An LA on eSEND asks for advice; where the LA is off eSEND, the requester (or the school's SENCo or
 *    head) does, as Mode C allows (U1).
 *  - Advisers with an account get a case link scoped to advice (U13); those without get a secure link with a
 *    one-time code (U2).
 *  - Submitted advice is locked and versioned, and shared with the other advisers unless a hold is recorded (U3).
 */
type AR = Prisma.AdviceRequestGetPayload<object>;
const LA: Role[] = ["LA_USER", "LA_ADMIN"];
const LEADS: Role[] = ["SENCO", "HEADTEACHER"];
const OPEN = ["REQUESTED", "CHANGES_REQUESTED"];

export class AdviceError extends AuthzError {}

/** Who coordinates advice for this child: the LA on eSEND, or (off eSEND) the requester and school leads. */
export async function coordinates(user: SessionUser, pupil: Pupil) {
  const { mode } = await councilModeForPupil(pupil.id);
  if (LA.includes(user.role)) return mode === "NATIVE";
  if (mode === "NATIVE") return false;
  if (LEADS.includes(user.role) && user.organisationId === pupil.tenantId) return true;
  const req = await prisma.assessmentRequest.findFirst({ where: { pupilId: pupil.id, requesterUserId: user.id, status: { in: ["SUBMITTED", "DECIDED"] } } });
  return Boolean(req && req.route !== "R6");
}

/** U13: an adviser's active advice link to this child. */
export async function activeLink(userId: string, pupilId: string, scope = "ADVICE", now = new Date()) {
  const links = await prisma.caseLink.findMany({ where: { pupilId, userId } });
  return links.find((l) => l.scope === scope && !l.endedAt && l.startsAt <= now && (!l.endsAt || l.endsAt > now)) ?? null;
}

/** Ask one adviser for one kind of advice. */
export async function requestAdvice(user: SessionUser, pupil: Pupil, b: Record<string, unknown>) {
  if (!(await coordinates(user, pupil))) throw new AdviceError("FORBIDDEN", 403);
  const adviceType = String(b.adviceType ?? "") as AdviceType;
  if (!ADVICE_TYPES.includes(adviceType)) throw new AdviceError("INVALID_ADVICE_TYPE", 400);
  const sendCase = await caseFor(pupil);
  let adviserUserId: string | null = null;
  let adviserName = cleanText(b.adviserName, 200);
  let adviserEmail = typeof b.adviserEmail === "string" ? b.adviserEmail.trim().toLowerCase() : null;
  let serviceId: string | null = null;
  if (b.serviceId) {
    const svc = await prisma.serviceDirectoryEntry.findUnique({ where: { id: String(b.serviceId) } });
    if (!svc || !svc.active) throw new AdviceError("UNKNOWN_SERVICE", 400);
    serviceId = svc.id;
    adviserName = adviserName || `${svc.leadName}, ${svc.name}`;
    adviserEmail = adviserEmail || svc.leadEmail;
  }
  if (b.adviserUserId) {
    const u = await prisma.user.findUnique({ where: { id: String(b.adviserUserId) } });
    if (!u || u.accessRevokedAt || isParentPool(u.role) || u.role === "SYSTEM_ADMIN") throw new AdviceError("INVALID_ADVISER", 400);
    adviserUserId = u.id;
    adviserName = u.name;
    adviserEmail = u.email;
  }
  if (!adviserName || !adviserEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adviserEmail)) throw new AdviceError("ADVISER_REQUIRED", 400);
  const dup = await prisma.adviceRequest.findFirst({ where: { pupilId: pupil.id, adviceType, adviserEmail, status: { in: OPEN } } });
  if (dup) throw Object.assign(new AdviceError("ALREADY_REQUESTED", 409), { existingId: dup.id });
  const now = new Date();
  const dueBy = adviceDue(now);
  const latestRequest = (await prisma.assessmentRequest.findMany({ where: { pupilId: pupil.id } })).filter((r) => r.route !== "R6").sort((a, c) => c.createdAt.getTime() - a.createdAt.getTime())[0];
  const ar = await prisma.adviceRequest.create({
    data: {
      caseId: sendCase.id,
      pupilId: pupil.id,
      tenantId: pupil.tenantId,
      requestId: latestRequest?.id ?? null,
      adviceType,
      adviserUserId,
      adviserName,
      adviserEmail,
      serviceId,
      requestedById: user.id,
      dueBy,
      status: "REQUESTED",
      familyNominated: b.familyNominated === true,
      remindersJson: [],
    },
  });
  if (adviserUserId) {
    await prisma.caseLink.create({ data: { caseId: sendCase.id, pupilId: pupil.id, userId: adviserUserId, scope: "ADVICE", startsAt: new Date(), grantedById: user.id, basis: `Advice request ${ar.id}`, endsAt: null } });
    await notify([adviserUserId], "request", "You have been asked for advice for an EHC needs assessment", `/app/pupils/${pupil.id}`);
  } else {
    await createSecureLink({ purpose: "ADVICE", targetId: ar.id, pupilId: pupil.id, tenantId: pupil.tenantId, email: adviserEmail, name: adviserName, createdById: user.id });
  }
  const { laId, mode } = await councilModeForPupil(pupil.id);
  await gatewayFor(mode, laId).record({
    kind: "ADVICE_REQUESTED",
    pupilId: pupil.id,
    schoolId: pupil.tenantId,
    entityType: "AdviceRequest",
    entityId: ar.id,
    detail: { adviceType, adviser: adviserName, dueBy, byLink: !adviserUserId },
    actor: user,
    source: LA.includes(user.role) ? "LA_SCREEN" : isParentPool(user.role) ? "RECORDED_BY_FAMILY" : "RECORDED_BY_SCHOOL",
  });
  return ar;
}

/** U7 and U8: ask every statutory adviser at once, from the provider directory. Returns what had no service. */
export async function requestStatutoryAdvice(user: SessionUser, pupil: Pupil, flags: { hearing?: boolean; vision?: boolean; armedForces?: boolean }) {
  if (!(await coordinates(user, pupil))) throw new AdviceError("FORBIDDEN", 403);
  const sendCase = await caseFor(pupil);
  await prisma.sendCase.update({ where: { id: sendCase.id }, data: { flagsJson: { hearing: Boolean(flags.hearing), vision: Boolean(flags.vision), armedForces: Boolean(flags.armedForces) } } });
  const { required, offered } = requiredAdvice({ age: ageYears(pupil.dateOfBirth), yearGroup: pupil.yearGroup, flags });
  const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
  const services = school?.laId ? await prisma.serviceDirectoryEntry.findMany({ where: { laId: school.laId, active: true } }) : [];
  const existing = await prisma.adviceRequest.findMany({ where: { pupilId: pupil.id } });
  const created: string[] = [];
  const missing: AdviceType[] = [];
  for (const type of required) {
    if (existing.some((e) => e.adviceType === type && e.status !== "CANCELLED" && e.status !== "DECLINED")) continue;
    // Educational advice comes from the child's own school: its headteacher (or SENCo).
    if (type === "EDUCATIONAL") {
      const head = (await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: { in: LEADS }, accessRevokedAt: null } })).sort((a) => (a.role === "HEADTEACHER" ? -1 : 1))[0];
      if (head) {
        created.push((await requestAdvice(user, pupil, { adviceType: type, adviserUserId: head.id })).id);
        continue;
      }
    }
    const svc = services.find((s) => s.serviceType === SERVICE_FOR[type]);
    if (!svc) {
      missing.push(type);
      continue;
    }
    created.push((await requestAdvice(user, pupil, { adviceType: type, serviceId: svc.id })).id);
  }
  return { created, missing, offered };
}

/** What this person may see of the advice for a child. */
export async function adviceVisibleTo(user: SessionUser, pupil: Pupil) {
  const all = await prisma.adviceRequest.findMany({ where: { pupilId: pupil.id } });
  const versions = await prisma.adviceVersion.findMany({ where: { pupilId: pupil.id } });
  const coordinator = await coordinates(user, pupil);
  const homeLead = LEADS.includes(user.role) && user.organisationId === pupil.tenantId;
  const family = isParentPool(user.role) && (await linkedFamily(pupil.id)).some((f) => f.id === user.id);
  const link = await activeLink(user.id, pupil.id);
  const seeAll = coordinator || LA.includes(user.role) || homeLead;
  return all
    .filter((a) => {
      if (a.adviserUserId === user.id) return true;
      if (seeAll) return true;
      const submitted = versions.some((v) => v.adviceRequestId === a.id);
      // U3: shared with the family and the other advisers once submitted, unless a hold is recorded.
      return submitted && !a.holdReason && (family || Boolean(link));
    })
    .map((a) => ({
      ...a,
      adviserEmail: seeAll ? a.adviserEmail : null,
      remindersJson: seeAll ? a.remindersJson : null,
      label: ADVICE_LABELS[a.adviceType as AdviceType] ?? a.adviceType,
      sections: adviceSections(a.adviceType as AdviceType),
      versions: versions.filter((v) => v.adviceRequestId === a.id).sort((x, y) => x.version - y.version),
      mine: a.adviserUserId === user.id,
    }));
}

/** Check and store one version of advice (U3); educational advice for a deaf or blind child needs a qualified teacher (U7). */
async function storeAdvice(ar: AR, b: Record<string, unknown>, by: { userId: string | null; name: string }) {
  if (!OPEN.includes(ar.status)) throw new AdviceError("ADVICE_LOCKED", 409);
  const sections = adviceSections(ar.adviceType as AdviceType);
  const input = (b.sections && typeof b.sections === "object" ? b.sections : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const s of sections) if (typeof input[s.id] === "string" && (input[s.id] as string).trim()) out[s.id] = (input[s.id] as string).trim().slice(0, 20000);
  const missing = sections.filter((s) => s.required && !out[s.id]).map((s) => s.text);
  if (missing.length) throw Object.assign(new AdviceError("INCOMPLETE", 400), { details: missing });
  const c = await prisma.sendCase.findUnique({ where: { id: ar.caseId } });
  const flags = (c?.flagsJson as { hearing?: boolean; vision?: boolean } | null) ?? {};
  if (ar.adviceType === "EDUCATIONAL" && (flags.hearing || flags.vision)) {
    const qt = cleanText(b.qualifiedTeacher, 200);
    if (!qt) throw new AdviceError("QUALIFIED_TEACHER_REQUIRED", 400);
    out.qualifiedTeacher = qt;
  }
  const outcomes = (Array.isArray(b.outcomes) ? b.outcomes : [])
    .slice(0, 30)
    .map((o) => ({ text: cleanText((o as Record<string, unknown>)?.text, 1000) ?? "", tags: (Array.isArray((o as Record<string, unknown>)?.tags) ? ((o as Record<string, unknown>).tags as unknown[]) : []).map(String).filter((t) => (OUTCOME_TAGS as readonly string[]).includes(t)) }))
    .filter((o) => o.text);
  const n = (await prisma.adviceVersion.count({ where: { adviceRequestId: ar.id } })) + 1;
  const v = await prisma.adviceVersion.create({
    data: { adviceRequestId: ar.id, pupilId: ar.pupilId, version: n, sectionsJson: out, outcomesJson: outcomes, attachmentId: typeof b.attachmentId === "string" ? b.attachmentId : null, submittedByUserId: by.userId, submittedByName: by.name },
  });
  await prisma.adviceRequest.update({ where: { id: ar.id }, data: { status: "SUBMITTED", changeRequestNote: null } });
  await writeAudit({ tenantId: ar.tenantId, actorId: by.userId, actorRole: null, action: "ADVICE_SUBMITTED", entityType: "AdviceRequest", entityId: ar.id, after: { version: n, adviceType: ar.adviceType, byLink: !by.userId } });
  await notify([ar.requestedById], "request", `${ADVICE_LABELS[ar.adviceType as AdviceType] ?? "Advice"} has been submitted`, `/app/pupils/${ar.pupilId}`);
  // When every requested advice is in, tell the coordinator (brief event table).
  const rest = await prisma.adviceRequest.findMany({ where: { pupilId: ar.pupilId, status: { in: OPEN } } });
  if (!rest.length) await notify([ar.requestedById], "request", "All the advice asked for has been submitted", `/app/pupils/${ar.pupilId}`);
  return v;
}

export async function submitAdvice(user: SessionUser, ar: AR, b: Record<string, unknown>) {
  if (ar.adviserUserId !== user.id) throw new AdviceError("FORBIDDEN", 403);
  return storeAdvice(ar, b, { userId: user.id, name: user.name });
}

export async function submitAdviceByLink(link: SecureLink, b: Record<string, unknown>) {
  const ar = await prisma.adviceRequest.findUnique({ where: { id: link.targetId } });
  if (!ar || ar.adviserUserId) throw new AdviceError("NOT_FOUND", 404);
  const v = await storeAdvice(ar, b, { userId: null, name: link.name });
  return { version: v.version };
}

/** What an adviser without an account sees after the one-time code. */
export async function adviceTaskFor(link: SecureLink) {
  const ar = await prisma.adviceRequest.findUnique({ where: { id: link.targetId } });
  if (!ar) return null;
  const pupil = await prisma.pupil.findUnique({ where: { id: ar.pupilId } });
  const versions = await prisma.adviceVersion.findMany({ where: { adviceRequestId: ar.id } });
  const aboutMe = await prisma.aboutMeProfile.findUnique({ where: { pupilId: ar.pupilId } });
  return {
    kind: "ADVICE",
    adviceType: ar.adviceType,
    label: ADVICE_LABELS[ar.adviceType as AdviceType],
    status: ar.status,
    dueBy: ar.dueBy,
    changeRequestNote: ar.changeRequestNote,
    sections: adviceSections(ar.adviceType as AdviceType),
    child: pupil ? { name: displayName(pupil), dateOfBirth: pupil.dateOfBirth.toISOString().slice(0, 10), yearGroup: pupil.yearGroup } : null,
    aboutMe: aboutMe?.body ?? null,
    request: ar.requestId ? `/api/requests/${ar.requestId}/pack?format=html` : null,
    lastVersion: versions.sort((a, b) => b.version - a.version)[0] ?? null,
  };
}

/** U3: the coordinator asks for changes; the adviser revises as a new version. */
export async function requestChanges(user: SessionUser, pupil: Pupil, ar: AR, note: string | null) {
  if (!(await coordinates(user, pupil))) throw new AdviceError("FORBIDDEN", 403);
  if (ar.status !== "SUBMITTED" || !note) throw new AdviceError(note ? "NOT_SUBMITTED" : "NOTE_REQUIRED", note ? 409 : 400);
  const updated = await prisma.adviceRequest.update({ where: { id: ar.id }, data: { status: "CHANGES_REQUESTED", changeRequestNote: note } });
  if (ar.adviserUserId) await notify([ar.adviserUserId], "request", "Changes have been asked for to your advice", `/app/pupils/${pupil.id}`);
  else if (ar.adviserEmail) await createSecureLink({ purpose: "ADVICE", targetId: ar.id, pupilId: pupil.id, tenantId: pupil.tenantId, email: ar.adviserEmail, name: ar.adviserName, createdById: user.id });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "ADVICE_CHANGES_REQUESTED", entityType: "AdviceRequest", entityId: ar.id });
  return updated;
}

export async function setHold(user: SessionUser, pupil: Pupil, ar: AR, reason: string | null) {
  if (!(await coordinates(user, pupil))) throw new AdviceError("FORBIDDEN", 403);
  const updated = await prisma.adviceRequest.update({ where: { id: ar.id }, data: { holdReason: reason } });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: reason ? "ADVICE_HOLD_SET" : "ADVICE_HOLD_LIFTED", entityType: "AdviceRequest", entityId: ar.id, after: { reason } });
  return updated;
}

/** U7: the family named an adviser; record whether the LA asked them and why. */
export async function recordNomination(user: SessionUser, pupil: Pupil, ar: AR, outcome: string, reason: string | null) {
  if (!(await coordinates(user, pupil))) throw new AdviceError("FORBIDDEN", 403);
  if (!ar.familyNominated) throw new AdviceError("NOT_NOMINATED", 400);
  if (!["ACCEPTED", "DECLINED"].includes(outcome) || !reason) throw new AdviceError("OUTCOME_AND_REASON_REQUIRED", 400);
  const updated = await prisma.adviceRequest.update({ where: { id: ar.id }, data: { nominationOutcome: outcome, nominationReason: reason, ...(outcome === "DECLINED" ? { status: "DECLINED" } : {}) } });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "ADVICE_NOMINATION_DECIDED", entityType: "AdviceRequest", entityId: ar.id, after: { outcome, reason } });
  return updated;
}

/** U7: existing advice is enough, agreed by the adviser, the LA and the rights-holder; attached instead of asked again. */
export async function recordExistingAdvice(user: SessionUser, pupil: Pupil, b: Record<string, unknown>) {
  if (!(await coordinates(user, pupil))) throw new AdviceError("FORBIDDEN", 403);
  const adviceType = String(b.adviceType ?? "") as AdviceType;
  if (!ADVICE_TYPES.includes(adviceType)) throw new AdviceError("INVALID_ADVICE_TYPE", 400);
  if (b.adviserAgrees !== true || b.laAgrees !== true || b.rightsHolderAgrees !== true) throw new AdviceError("ALL_MUST_AGREE", 400);
  const attachment = await prisma.attachment.findUnique({ where: { id: String(b.attachmentId || "") } });
  if (!attachment || attachment.pupilId !== pupil.id || attachment.hiddenAt) throw new AdviceError("ATTACHMENT_REQUIRED", 400);
  const sendCase = await caseFor(pupil);
  const ar = await prisma.adviceRequest.create({
    data: {
      caseId: sendCase.id,
      pupilId: pupil.id,
      tenantId: pupil.tenantId,
      adviceType,
      adviserName: cleanText(b.adviserName, 200) || attachment.authorName || "Existing advice",
      requestedById: user.id,
      dueBy: new Date(),
      status: "EXISTING_ACCEPTED",
      existingJson: { attachmentId: attachment.id, adviserAgrees: true, laAgrees: true, rightsHolderAgrees: true, note: cleanText(b.note, 1000), recordedAt: new Date().toISOString() },
    },
  });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "ADVICE_EXISTING_ACCEPTED", entityType: "AdviceRequest", entityId: ar.id, after: { adviceType, attachmentId: attachment.id } });
  return ar;
}

/** U4: reminders at weeks 2, 4 and 5; overdue escalates to the service lead at +5 working days, the LA at +10. */
export async function sendAdviceReminders(now = new Date()) {
  const open = await prisma.adviceRequest.findMany({ where: { status: { in: OPEN } } });
  const counts: Record<string, number> = {};
  for (const ar of open) {
    const sent = ((ar.remindersJson as { kind: string }[] | null) ?? []).map((r) => r.kind);
    const step = dueReminder(ar.requestedAt, ar.dueBy, sent, now, addWorkingDays);
    if (!step) continue;
    const link = `/app/pupils/${ar.pupilId}`;
    if (step.startsWith("W")) {
      if (ar.adviserUserId) await notify([ar.adviserUserId], "request", `Reminder: advice is due by ${ar.dueBy.toISOString().slice(0, 10)}`, link);
      else if (ar.adviserEmail) {
        const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: ar.pupilId } });
        await createSecureLink({ purpose: "ADVICE", targetId: ar.id, pupilId: ar.pupilId, tenantId: pupil.tenantId, email: ar.adviserEmail, name: ar.adviserName, createdById: ar.requestedById });
      }
    } else if (step === "ESC5") {
      const svc = ar.serviceId ? await prisma.serviceDirectoryEntry.findUnique({ where: { id: ar.serviceId } }) : null;
      if (svc) await queueEmail({ toEmail: svc.leadEmail, template: "alert", link });
      await notify([ar.requestedById], "statutory", "Advice is overdue and has been escalated to the service lead", link);
    } else {
      const school = await prisma.organisation.findUnique({ where: { id: ar.tenantId } });
      const admins = school?.laId ? await prisma.user.findMany({ where: { organisationId: school.laId, role: "LA_ADMIN", accessRevokedAt: null } }) : [];
      await notify([ar.requestedById, ...admins.map((a) => a.id)], "statutory", "Advice is 10 working days overdue", link);
    }
    await prisma.adviceRequest.update({ where: { id: ar.id }, data: { remindersJson: [...((ar.remindersJson as unknown[] | null) ?? []), { kind: step, at: now.toISOString() }] as Prisma.InputJsonValue } });
    counts[step] = (counts[step] ?? 0) + 1;
  }
  return counts;
}
