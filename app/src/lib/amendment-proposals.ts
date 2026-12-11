import type { Prisma, Pupil, Role } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { AuthzError, mayAmendPlans, requireFamilyWrite } from "./authz";
import { isParentPool } from "./rbac";
import { writeAudit } from "./audit";
import { notify } from "./notify";
import { cleanText } from "./input";
import { councilFor, councilModeForPupil, gatewayFor } from "./council";
import { linkedFamily, sendiassText } from "./requests";
import { DOC_TYPES } from "./documents";

/**
 * Epic P (native council, behind X1): proposed amendments after an annual review.
 *  P1  a draft is a change set; each change carries the old wording, the new wording, a reason and evidence.
 *      It is hidden from everyone but LA authors until served.
 *  P2  serving sends the plan, the changes, the evidence and the right to ask for a setting to the family,
 *      who have at least 15 days (the day served is day 1) to comment, ask for a meeting or ask for a setting.
 *      The current school, and any eSEND school the family asks for, are consulted.
 *  P3  within 8 weeks of serving, the LA issues the amended plan or a notice that it will not amend, to the
 *      family, the setting and the health commissioning body, with appeal and mediation information.
 */
type Draft = Prisma.PlanAmendmentDraftGetPayload<object>;
export type ProposedChange = {
  target: string;
  op: string;
  itemRef?: string;
  field?: string;
  newValue?: string;
  section?: string;
  frequency?: string;
  provider?: string;
  previousValue?: string | null;
  reason?: string;
  evidenceIds?: string[];
};

export const RESPONSE_DAYS = 15;
export const FINAL_WEEKS = 8;
export const RESPONSE_KINDS = ["COMMENT", "MEETING", "SETTING"] as const;
export const SETTING_TYPES = ["MAINSTREAM", "SPECIAL", "INDEPENDENT_SPECIAL", "FE_COLLEGE", "OTHER"] as const;
const SCHOOL_LEADS: Role[] = ["SENCO", "HEADTEACHER"];
const LA: Role[] = ["LA_USER", "LA_ADMIN"];

export const APPEAL_TEXT =
  "You can appeal to the First-tier Tribunal (Special Educational Needs and Disability) within 2 months of the date of this notice, or 1 month from the date of a mediation certificate if that is later. Before appealing, you must contact a mediation adviser, unless the appeal is only about the school or setting named in the plan. You can also ask for mediation about health or social care parts of the plan.";

export class ProposalError extends AuthzError {}

/** Day served is day 1: 15 days means the last day to respond is the served date plus 14 days, to midnight. */
export function responseWindow(servedAt: Date) {
  const d = new Date(Date.UTC(servedAt.getUTCFullYear(), servedAt.getUTCMonth(), servedAt.getUTCDate() + RESPONSE_DAYS - 1, 23, 59, 59, 999));
  return d;
}
export const finalDeadline = (servedAt: Date) => new Date(servedAt.getTime() + FINAL_WEEKS * 7 * 86_400_000);

const changesOf = (d: Pick<Draft, "changesJson">) => ((d.changesJson as ProposedChange[] | null) ?? []).filter((c) => c && typeof c === "object");

/** P1: per-change reasons and evidence, checked against the child's own evidence files. */
export async function annotateChanges<T extends object>(pupilId: string, resolved: T[], raw: unknown) {
  const input = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  const files = await prisma.attachment.findMany({ where: { pupilId, kind: "EVIDENCE", hiddenAt: null } });
  const ids = new Set(files.map((f) => f.id));
  return resolved.map((c, i) => ({
    ...c,
    reason: cleanText(input[i]?.reason, 2000) ?? undefined,
    evidenceIds: (Array.isArray(input[i]?.evidenceIds) ? (input[i].evidenceIds as unknown[]) : []).map(String).filter((id) => ids.has(id)).slice(0, 20),
  }));
}

async function isFamily(user: SessionUser, pupilId: string) {
  return isParentPool(user.role) && (await linkedFamily(pupilId)).some((f) => f.id === user.id);
}
const homeLead = (user: SessionUser, pupil: Pupil) => SCHOOL_LEADS.includes(user.role) && user.organisationId === pupil.tenantId;

/** What this person sees: LA authors see drafts too; the family and school see proposals once served. */
export async function proposalsFor(user: SessionUser, pupil: Pupil) {
  const author = LA.includes(user.role) && (await mayAmendPlans(user));
  const family = await isFamily(user, pupil.id);
  const lead = homeLead(user, pupil);
  const consultedOrgs = user.organisationId ? (await prisma.amendmentConsultation.findMany({ where: { pupilId: pupil.id, organisationId: user.organisationId } })).map((c) => c.draftId) : [];
  const consulted = SCHOOL_LEADS.includes(user.role) && consultedOrgs.length > 0;
  if (!author && !family && !lead && !consulted && !LA.includes(user.role)) return [];
  const drafts = await prisma.planAmendmentDraft.findMany({ where: { pupilId: pupil.id } });
  const visible = drafts.filter((d) => (author ? true : d.status !== "DRAFT" && d.status !== "WITHDRAWN" && d.servedAt && (family || lead || LA.includes(user.role) || consultedOrgs.includes(d.id))));
  const files = await prisma.attachment.findMany({ where: { pupilId: pupil.id, kind: "EVIDENCE" } });
  const now = new Date();
  const out = [];
  for (const d of visible.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())) {
    const responses = await prisma.amendmentResponse.findMany({ where: { draftId: d.id } });
    const consultations = await prisma.amendmentConsultation.findMany({ where: { draftId: d.id } });
    out.push({
      id: d.id,
      status: d.status,
      reason: d.reason,
      effectiveDate: d.effectiveDate,
      basedOnVersionId: d.basedOnVersionId,
      issuedVersionId: d.issuedVersionId,
      servedAt: d.servedAt,
      responseDueBy: d.responseDueBy,
      finalDueBy: d.finalDueBy,
      windowOpen: Boolean(d.responseDueBy && d.responseDueBy > now),
      overdue: d.status === "SERVED" && Boolean(d.finalDueBy && d.finalDueBy < now),
      outcomeAt: d.outcomeAt,
      outcomeReason: d.outcomeReason,
      notice: d.noticeJson,
      changes: changesOf(d).map((c) => ({
        ...c,
        evidence: (c.evidenceIds ?? []).map((id) => {
          const f = files.find((x) => x.id === id);
          return { id, label: f ? (DOC_TYPES[f.docType ?? ""]?.label ?? f.filename) : "File no longer available" };
        }),
      })),
      // The family sees their own responses; LA, the school and authors see them all.
      responses: responses.filter((r) => !family || r.userId === user.id || author || lead),
      consultations: consultations.map((c) => ({ ...c, mine: Boolean(user.organisationId && c.organisationId === user.organisationId && SCHOOL_LEADS.includes(user.role)) })),
      canAuthor: author,
      canRespond: family && d.status === "SERVED",
    });
  }
  return out;
}

async function loadDraft(id: string) {
  const d = await prisma.planAmendmentDraft.findUnique({ where: { id } });
  if (!d) throw new ProposalError("NOT_FOUND", 404);
  return d;
}

async function requireAuthor(user: SessionUser, pupilId: string) {
  if (!LA.includes(user.role) || !(await mayAmendPlans(user))) throw new ProposalError("PLAN_AMEND_FORBIDDEN", 403);
  const { mode } = await councilModeForPupil(pupilId);
  if (mode !== "NATIVE") throw new ProposalError(mode === "INTEGRATED" ? "COUNCIL_INTEGRATED" : "COUNCIL_OFF_PLATFORM", 409);
}

/** P2: serve the proposals. Every change needs its reason first. */
export async function serveProposal(user: SessionUser, pupil: Pupil, draftId: string, now = new Date()) {
  await requireAuthor(user, pupil.id);
  const d = await loadDraft(draftId);
  if (d.pupilId !== pupil.id || d.status !== "DRAFT") throw new ProposalError("NOT_A_DRAFT", 409);
  const current = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
  if (!current || current.id !== d.basedOnVersionId) throw new ProposalError("PLAN_CHANGED_SINCE_DRAFT", 409);
  const changes = changesOf(d);
  if (!changes.length) throw new ProposalError("NO_CHANGES", 400);
  const missing = changes.filter((c) => !c.reason).length;
  if (missing) throw Object.assign(new ProposalError("CHANGE_REASON_REQUIRED", 400), { details: [`${missing} change(s) have no reason`] });
  const responseDueBy = responseWindow(now);
  const finalDueBy = finalDeadline(now);
  const served = await prisma.planAmendmentDraft.update({ where: { id: d.id }, data: { status: "SERVED", servedAt: now, servedById: user.id, responseDueBy, finalDueBy, remindersJson: [] } });
  const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
  await prisma.amendmentConsultation.create({ data: { draftId: d.id, pupilId: pupil.id, organisationId: pupil.tenantId, settingName: school?.name ?? "Current school", sentAt: now } });
  const family = await linkedFamily(pupil.id);
  const leads = await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: { in: SCHOOL_LEADS }, accessRevokedAt: null } });
  const link = `/app/pupils/${pupil.id}`;
  await notify(family.map((f) => f.id), "decision", `Proposed changes to the plan: you have until ${responseDueBy.toISOString().slice(0, 10)} to respond`, link);
  await notify(leads.map((l) => l.id), "decision", "The council is proposing changes to a plan and is consulting the school", link);
  const { laId, mode } = await councilModeForPupil(pupil.id);
  await gatewayFor(mode, laId).record({ kind: "AMENDMENT_PROPOSED", pupilId: pupil.id, schoolId: pupil.tenantId, entityType: "PlanAmendmentDraft", entityId: d.id, detail: { changes: changes.length, responseDueBy, finalDueBy }, actor: user, occurredAt: now, source: "LA_SCREEN" });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "AMENDMENT_PROPOSALS_SERVED", entityType: "PlanAmendmentDraft", entityId: d.id, after: { responseDueBy, finalDueBy, changes: changes.length } });
  return served;
}

/** P2: the family responds: a comment, a request for a meeting, or a setting (structured, as V8). */
export async function respondToProposal(user: SessionUser, pupil: Pupil, draftId: string, b: Record<string, unknown>, now = new Date()) {
  if (!(await isFamily(user, pupil.id))) throw new ProposalError("FORBIDDEN", 403);
  await requireFamilyWrite(user, pupil.id);
  const d = await loadDraft(draftId);
  if (d.pupilId !== pupil.id || d.status !== "SERVED") throw new ProposalError("NOT_OPEN", 409);
  const kind = String(b.kind ?? "");
  if (!(RESPONSE_KINDS as readonly string[]).includes(kind)) throw new ProposalError("INVALID_KIND", 400);
  const text = cleanText(b.text, 4000);
  let settingName: string | null = null;
  let settingOrganisationId: string | null = null;
  let settingType: string | null = null;
  if (kind === "SETTING") {
    if (b.settingOrganisationId) {
      const org = await prisma.organisation.findUnique({ where: { id: String(b.settingOrganisationId) } });
      if (!org || org.type !== "SCHOOL") throw new ProposalError("UNKNOWN_SETTING", 400);
      settingOrganisationId = org.id;
      settingName = org.name;
    } else settingName = cleanText(b.settingName, 200);
    settingType = (SETTING_TYPES as readonly string[]).includes(String(b.settingType)) ? String(b.settingType) : null;
    if (!settingName || !settingType) throw new ProposalError("SETTING_REQUIRED", 400);
  } else if (!text && kind === "COMMENT") throw new ProposalError("TEXT_REQUIRED", 400);
  const late = Boolean(d.responseDueBy && now > d.responseDueBy);
  const r = await prisma.amendmentResponse.create({ data: { draftId: d.id, pupilId: pupil.id, userId: user.id, kind, text, settingName, settingOrganisationId, settingType, late } });
  // A setting the family asks for is consulted on the changes; an eSEND school hears about it directly.
  if (kind === "SETTING") {
    const existing = await prisma.amendmentConsultation.findMany({ where: { draftId: d.id } });
    if (!existing.some((c) => (settingOrganisationId ? c.organisationId === settingOrganisationId : c.settingName === settingName))) {
      await prisma.amendmentConsultation.create({ data: { draftId: d.id, pupilId: pupil.id, organisationId: settingOrganisationId, settingName: settingName!, sentAt: now } });
      if (settingOrganisationId) {
        const leads = await prisma.user.findMany({ where: { organisationId: settingOrganisationId, role: { in: SCHOOL_LEADS }, accessRevokedAt: null } });
        await notify(leads.map((l) => l.id), "decision", "A council is consulting your school about a child's plan", `/app/consultations/${d.id}`);
      }
    }
  }
  const authors = d.servedById ? [d.servedById] : [];
  await notify(authors, "decision", kind === "MEETING" ? "The family has asked for a meeting about proposed changes" : "The family has responded to proposed changes", `/app/pupils/${pupil.id}`);
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "AMENDMENT_RESPONSE", entityType: "PlanAmendmentDraft", entityId: d.id, after: { kind, late } });
  return r;
}

/** P2: a consulted school answers. */
export async function answerConsultation(user: SessionUser, consultationId: string, text: string | null) {
  const c = await prisma.amendmentConsultation.findUnique({ where: { id: consultationId } });
  if (!c || !c.organisationId || c.organisationId !== user.organisationId || !SCHOOL_LEADS.includes(user.role)) throw new ProposalError("NOT_FOUND", 404);
  if (!text) throw new ProposalError("TEXT_REQUIRED", 400);
  const d = await loadDraft(c.draftId);
  if (d.status !== "SERVED") throw new ProposalError("NOT_OPEN", 409);
  const updated = await prisma.amendmentConsultation.update({ where: { id: c.id }, data: { responseText: text, respondedAt: new Date(), respondedById: user.id } });
  await notify([d.servedById], "decision", `${c.settingName} has responded to the consultation`, `/app/pupils/${c.pupilId}`);
  await writeAudit({ tenantId: c.organisationId, actorId: user.id, actorRole: user.role, action: "AMENDMENT_CONSULTATION_ANSWERED", entityType: "AmendmentConsultation", entityId: c.id });
  return updated;
}

async function sendNotice(user: SessionUser, pupil: Pupil, d: Draft, outcome: "ISSUED" | "NOT_AMENDED", healthBody: string | null) {
  const family = await linkedFamily(pupil.id);
  const consultations = await prisma.amendmentConsultation.findMany({ where: { draftId: d.id } });
  const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
  const dir = school?.laId ? await prisma.laDirectoryEntry.findFirst({ where: { organisationId: school.laId } }) : null;
  const sendiass = sendiassText(dir);
  const notice = {
    outcome,
    recipients: [...family.map((f) => f.name), ...new Set(consultations.map((c) => c.settingName)), ...(healthBody ? [healthBody] : [])],
    healthBody,
    appealText: APPEAL_TEXT,
    sendiass,
  };
  const leads = await prisma.user.findMany({ where: { organisationId: { in: [pupil.tenantId, ...consultations.map((c) => c.organisationId).filter((x): x is string => Boolean(x))] }, role: { in: SCHOOL_LEADS }, accessRevokedAt: null } });
  const link = `/app/pupils/${pupil.id}`;
  await notify([...family.map((f) => f.id), ...leads.map((l) => l.id)], "decision", outcome === "ISSUED" ? "The amended plan has been issued" : "The council has decided not to amend the plan", link);
  return notice;
}

/** P3: issue the amended plan, never before the family's 15 days are up. */
export async function issueProposal(user: SessionUser, pupil: Pupil, draftId: string, b: Record<string, unknown>, now = new Date()) {
  await requireAuthor(user, pupil.id);
  const d = await loadDraft(draftId);
  if (d.pupilId !== pupil.id || d.status !== "SERVED") throw new ProposalError("NOT_SERVED", 409);
  if (d.responseDueBy && now <= d.responseDueBy) throw Object.assign(new ProposalError("RESPONSE_WINDOW_OPEN", 409), { details: [d.responseDueBy.toISOString()] });
  const reason = cleanText(b.reason, 2000) || d.reason;
  const effective = b.effectiveDate ? new Date(String(b.effectiveDate)) : d.effectiveDate;
  if (!reason) throw new ProposalError("REASON_REQUIRED", 400);
  if (!effective || Number.isNaN(effective.getTime())) throw new ProposalError("EFFECTIVE_DATE_REQUIRED", 400);
  const version = await (await councilFor(pupil.id)).issueAmendment(
    { pupilId: pupil.id, actorId: user.id, actorRole: user.role, reason, effectiveDate: effective, authorityRef: d.authorityRef ?? undefined, changes: d.changesJson },
    pupil.tenantId
  );
  const notice = await sendNotice(user, pupil, d, "ISSUED", cleanText(b.healthBody, 200));
  const updated = await prisma.planAmendmentDraft.update({ where: { id: d.id }, data: { status: "ISSUED", issuedVersionId: version.id, outcomeAt: now, reason, effectiveDate: effective, noticeJson: notice as unknown as Prisma.InputJsonValue } });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "AMENDMENT_ISSUED_AFTER_PROPOSALS", entityType: "PlanAmendmentDraft", entityId: d.id, after: { versionId: version.id, late: Boolean(d.finalDueBy && now > d.finalDueBy) } });
  return { draft: updated, version };
}

/** P3: notice that the plan will not be amended, with reasons and appeal rights. */
export async function declineProposal(user: SessionUser, pupil: Pupil, draftId: string, b: Record<string, unknown>, now = new Date()) {
  await requireAuthor(user, pupil.id);
  const d = await loadDraft(draftId);
  if (d.pupilId !== pupil.id || d.status !== "SERVED") throw new ProposalError("NOT_SERVED", 409);
  const reason = cleanText(b.reason, 2000);
  if (!reason) throw new ProposalError("REASON_REQUIRED", 400);
  const notice = await sendNotice(user, pupil, d, "NOT_AMENDED", cleanText(b.healthBody, 200));
  const updated = await prisma.planAmendmentDraft.update({ where: { id: d.id }, data: { status: "NOT_AMENDED", outcomeAt: now, outcomeReason: reason, noticeJson: notice as unknown as Prisma.InputJsonValue } });
  const { laId, mode } = await councilModeForPupil(pupil.id);
  await gatewayFor(mode, laId).record({ kind: "AMENDMENT_NOT_MADE", pupilId: pupil.id, schoolId: pupil.tenantId, entityType: "PlanAmendmentDraft", entityId: d.id, detail: { reason }, actor: user, occurredAt: now, source: "LA_SCREEN" });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "AMENDMENT_NOT_MADE", entityType: "PlanAmendmentDraft", entityId: d.id, after: { reason } });
  return updated;
}

/** P3: the daily job warns LA authors 2 weeks before the 8-week deadline and when it passes. */
export async function sendAmendmentDeadlineAlerts(now = new Date()) {
  const served = await prisma.planAmendmentDraft.findMany({ where: { status: "SERVED" } });
  let sent = 0;
  for (const d of served) {
    if (!d.finalDueBy) continue;
    const done = ((d.remindersJson as { kind: string }[] | null) ?? []).map((r) => r.kind);
    const step = now > d.finalDueBy ? "OVERDUE" : d.finalDueBy.getTime() - now.getTime() <= 14 * 86_400_000 ? "TWO_WEEKS" : null;
    if (!step || done.includes(step)) continue;
    const school = await prisma.organisation.findUnique({ where: { id: d.tenantId } });
    const admins = step === "OVERDUE" && school?.laId ? await prisma.user.findMany({ where: { organisationId: school.laId, role: "LA_ADMIN", accessRevokedAt: null } }) : [];
    await notify([d.servedById, ...admins.map((a) => a.id)], "statutory", step === "OVERDUE" ? "The 8-week deadline for an amended plan has passed" : `The amended plan, or a notice not to amend, is due by ${d.finalDueBy.toISOString().slice(0, 10)}`, `/app/pupils/${d.pupilId}`);
    await prisma.planAmendmentDraft.update({ where: { id: d.id }, data: { remindersJson: [...done.map((kind) => ({ kind })), { kind: step, at: now.toISOString() }] } });
    sent++;
  }
  return sent;
}

/** P2: what a consulted school that is not the child's own sees: the child, the changes and their reasons. */
export async function consultationView(user: SessionUser, draftId: string) {
  if (!SCHOOL_LEADS.includes(user.role) || !user.organisationId) throw new ProposalError("NOT_FOUND", 404);
  const c = await prisma.amendmentConsultation.findFirst({ where: { draftId, organisationId: user.organisationId } });
  if (!c) throw new ProposalError("NOT_FOUND", 404);
  const d = await loadDraft(draftId);
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: d.pupilId } });
  return {
    consultation: c,
    status: d.status,
    responseDueBy: d.responseDueBy,
    child: { name: pupil.preferredName || pupil.legalName, dateOfBirth: pupil.dateOfBirth, yearGroup: pupil.yearGroup },
    changes: changesOf(d).map((c) => ({ target: c.target, op: c.op, itemRef: c.itemRef, section: c.section, previousValue: c.previousValue, newValue: c.newValue, reason: c.reason })),
  };
}
