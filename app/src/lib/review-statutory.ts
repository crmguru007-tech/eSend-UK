import { addWeeks } from "date-fns";
import { prisma } from "./db";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { getSettings } from "./settings";
import { yearNumber } from "./review-rules";
import { ageYears } from "./pupils";
import { ratingLabel } from "./ratings";

/**
 * Epic O, statutory pieces. SEND Regulations 2014: regulation 20(1) (who must be invited), 20(2) and (4)
 * (invitations and advice at least two weeks before the meeting), and regulation 18 (phase transfer
 * deadlines: 15 February, or 31 March for secondary to post-16).
 */

export const INVITE_CATEGORIES = {
  PARENT: "Parent or carer",
  YOUNG_PERSON: "The young person",
  SETTING: "The school or setting (headteacher or their representative)",
  LA_SEN: "Council SEN officer",
  HEALTH: "Health professional",
  SOCIAL_CARE: "Council social care officer",
  ADVISER: "Other adviser",
  FAMILY_REQUESTED: "Asked for by the family",
} as const;
export type InviteCategory = keyof typeof INVITE_CATEGORIES;
/** Regulation 20(1): these must be invited. The parent, or the young person once over compulsory school age. */
export const REQUIRED: InviteCategory[] = ["SETTING", "LA_SEN", "HEALTH", "SOCIAL_CARE"];
export const INVITE_MIN_WEEKS = 2;

export function requiredFor(rightsHolder: string | null | undefined): InviteCategory[] {
  return [rightsHolder === "YOUNG_PERSON" ? "YOUNG_PERSON" : "PARENT", ...REQUIRED];
}

/** Which required invitees are still missing from a list. */
export function missingRequired(categories: string[], rightsHolder?: string | null) {
  return requiredFor(rightsHolder).filter((c) => !categories.includes(c));
}

async function loadPack(user: SessionUser, packId: string) {
  const pack = await prisma.reviewPack.findUnique({ where: { id: packId } });
  if (!pack) throw new AuthzError("NOT_FOUND", 404);
  return pack;
}

const leadsSchool = (user: SessionUser, tenantId: string) => ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === tenantId;

/** O3: pre-fill the people the regulations require, from the child's record. */
export async function prefillInvitations(user: SessionUser, packId: string) {
  const pack = await loadPack(user, packId);
  if (!leadsSchool(user, pack.tenantId)) throw new AuthzError("FORBIDDEN", 403);
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
  const school = await prisma.organisation.findUnique({ where: { id: pack.tenantId } });
  const existing = await prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id } });
  const have = (userId: string | null, cat: string) => existing.some((e) => e.category === cat && (userId ? e.userId === userId : true));
  const rows: { category: InviteCategory; name: string; userId: string | null; email?: string | null }[] = [];
  if (pupil.rightsHolder === "YOUNG_PERSON") {
    const yp = await prisma.user.findFirst({ where: { role: "PUPIL", id: { in: (await prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id } })).map((l) => l.parentUserId) } } });
    rows.push({ category: "YOUNG_PERSON", name: pupil.preferredName || pupil.legalName, userId: yp?.id ?? null });
  }
  const parents = await prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id } });
  const parentUsers = await prisma.user.findMany({ where: { id: { in: parents.map((p) => p.parentUserId) }, accessRevokedAt: null } });
  for (const p of parentUsers.filter((x) => x.role === "PARENT")) rows.push({ category: "PARENT", name: p.name, userId: p.id, email: p.email });
  const head = await prisma.user.findFirst({ where: { organisationId: pack.tenantId, role: "HEADTEACHER", accessRevokedAt: null } });
  rows.push({ category: "SETTING", name: head ? `${head.name} (${school?.name ?? "school"})` : school?.name ?? "The school", userId: head?.id ?? null });
  const assigned = await prisma.pupilAssignment.findMany({ where: { pupilId: pupil.id, active: true } });
  const links = await prisma.caseLink.findMany({ where: { pupilId: pupil.id, endedAt: null } });
  const people = await prisma.user.findMany({ where: { id: { in: [...assigned.map((a) => a.userId), ...links.map((l) => l.userId)] }, accessRevokedAt: null } });
  const la = people.filter((p) => p.role === "LA_USER" || p.role === "LA_ADMIN");
  if (la.length) for (const o of la) rows.push({ category: "LA_SEN", name: o.name, userId: o.id, email: o.email });
  else if (school?.laId) {
    const officer = await prisma.user.findFirst({ where: { organisationId: school.laId, role: { in: ["LA_USER", "LA_ADMIN"] }, accessRevokedAt: null } });
    const laOrg = await prisma.organisation.findUnique({ where: { id: school.laId } });
    rows.push({ category: "LA_SEN", name: officer ? officer.name : `${laOrg?.name ?? "Council"} SEN team`, userId: officer?.id ?? null });
  } else rows.push({ category: "LA_SEN", name: "Council SEN team (add the officer)", userId: null });
  const health = people.filter((p) => p.role === "HEALTH_PROFESSIONAL");
  rows.push(...(health.length ? health.map((h) => ({ category: "HEALTH" as const, name: h.name, userId: h.id, email: h.email })) : [{ category: "HEALTH" as const, name: "Health professional (add the name)", userId: null }]));
  const social = people.filter((p) => p.role === "SOCIAL_WORKER");
  rows.push(...(social.length ? social.map((h) => ({ category: "SOCIAL_CARE" as const, name: h.name, userId: h.id, email: h.email })) : [{ category: "SOCIAL_CARE" as const, name: "Social care officer (add the name)", userId: null }]));
  for (const o of people.filter((p) => ["EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(p.role))) rows.push({ category: "ADVISER", name: o.name, userId: o.id, email: o.email });
  let added = 0;
  for (const r of rows) {
    if (have(r.userId, r.category) && (r.userId || existing.some((e) => e.category === r.category))) continue;
    await prisma.reviewInvitation.create({
      data: { reviewPackId: pack.id, pupilId: pack.pupilId, tenantId: pack.tenantId, category: r.category, name: r.name, userId: r.userId, email: r.email ?? null, requestedByFamily: false, addedById: user.id, createdAt: new Date() },
    });
    added++;
  }
  return added;
}

/** O3: add one invitee. Families can add people they want there; each addition is recorded. */
export async function addInvitation(user: SessionUser, packId: string, input: { category: string; name: string; email?: string | null; userId?: string | null }) {
  const pack = await loadPack(user, packId);
  const family = user.role === "PARENT" || user.role === "PUPIL";
  if (family) {
    const link = await prisma.parentPupilLink.findFirst({ where: { pupilId: pack.pupilId, parentUserId: user.id } });
    if (!link) throw new AuthzError("FORBIDDEN", 403);
  } else if (!leadsSchool(user, pack.tenantId)) throw new AuthzError("FORBIDDEN", 403);
  const category = family ? "FAMILY_REQUESTED" : input.category in INVITE_CATEGORIES ? input.category : "ADVISER";
  const name = input.name.trim().slice(0, 200);
  if (!name) throw new AuthzError("NAME_REQUIRED", 400);
  const inv = await prisma.reviewInvitation.create({
    data: { reviewPackId: pack.id, pupilId: pack.pupilId, tenantId: pack.tenantId, category, name, email: input.email?.trim().slice(0, 200) || null, userId: input.userId || null, requestedByFamily: family, addedById: user.id, createdAt: new Date() },
  });
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: family ? "REVIEW_INVITEE_ADDED_BY_FAMILY" : "REVIEW_INVITEE_ADDED", entityType: "ReviewInvitation", entityId: inv.id, after: { category } });
  if (family) {
    const leads = await prisma.user.findMany({ where: { organisationId: pack.tenantId, role: { in: ["SENCO"] }, accessRevokedAt: null } });
    await notify(leads.map((l) => l.id), "review", "A family asked for someone to be invited to a review", `/app/pupils/${pack.pupilId}`);
  }
  return inv;
}

/**
 * O3: send the invitations. Regulation 20(2) needs at least two weeks' notice; a later send needs a reason.
 * All required invitees must be on the list first.
 */
export async function sendInvitations(user: SessionUser, packId: string, lateReason?: string, now = new Date()) {
  const pack = await loadPack(user, packId);
  if (!leadsSchool(user, pack.tenantId)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.meetingDate) throw new AuthzError("MEETING_DATE_REQUIRED", 400);
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
  const list = await prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id } });
  const missing = missingRequired(list.map((i) => i.category), pupil.rightsHolder);
  if (missing.length) throw new AuthzError(`MISSING_REQUIRED_INVITEES:${missing.join(",")}`, 409);
  const late = now > addWeeks(pack.meetingDate, -INVITE_MIN_WEEKS);
  const reason = (lateReason ?? "").trim();
  if (late && !reason) throw new AuthzError("LATE_INVITATION_NEEDS_REASON", 400);
  const toSend = list.filter((i) => !i.sentAt);
  for (const i of toSend) await prisma.reviewInvitation.update({ where: { id: i.id }, data: { sentAt: now, lateReason: late ? reason.slice(0, 500) : null } });
  await notify(toSend.map((i) => i.userId), "review", `You are invited to an annual review meeting on ${pack.meetingDate.toLocaleDateString("en-GB")}`, `/app/pupils/${pack.pupilId}`);
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_INVITATIONS_SENT", entityType: "ReviewPack", entityId: pack.id, after: { count: toSend.length, late, reason: late ? reason : undefined } });
  return { sent: toSend.length, late, letter: invitationLetter(pack.meetingDate, pack.meetingLocation, Boolean(pack.meetingLink)) };
}

/** A plain invitation letter (MGT-02 layout to be agreed). Neutral: no diagnoses. */
export function invitationLetter(meetingDate: Date, location?: string | null, remote = false) {
  return [
    "Invitation to an annual review of an Education, Health and Care plan",
    `The meeting is on ${meetingDate.toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}${location ? ` at ${location}` : ""}${remote ? ", and you can join online with the link we send you" : ""}.`,
    "Please send any advice or information at least two weeks before the meeting, so it can be shared with everyone invited.",
    "If you cannot come, you can still send your views in writing.",
  ].join("\n\n");
}

/** O2: tell health and other advisers ahead of the meeting (default 6 weeks), once each. Nightly. */
export async function sendAdviserNotices(now = new Date()) {
  const packs = await prisma.reviewPack.findMany({ where: { status: "DRAFT" } });
  let sent = 0;
  for (const pack of packs) {
    if (!pack.meetingDate || pack.meetingDate < now) continue;
    const weeks = (await getSettings(pack.tenantId)).reviewAdviserNoticeWeeks;
    if (addWeeks(pack.meetingDate, -weeks) > now) continue;
    const invites = await prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id, earlyNoticeSentAt: null } });
    const advisers = invites.filter((i) => ["HEALTH", "SOCIAL_CARE", "ADVISER"].includes(i.category));
    if (!advisers.length) continue;
    await notify(advisers.map((a) => a.userId), "review", `An annual review meeting is on ${pack.meetingDate.toLocaleDateString("en-GB")}. Please send your advice at least two weeks before.`, `/app/pupils/${pack.pupilId}`);
    for (const a of advisers) await prisma.reviewInvitation.update({ where: { id: a.id }, data: { earlyNoticeSentAt: now } });
    await writeAudit({ tenantId: pack.tenantId, actorId: null, actorRole: null, action: "REVIEW_ADVISERS_NOTIFIED", entityType: "ReviewPack", entityId: pack.id, after: { count: advisers.length } });
    sent += advisers.length;
  }
  return sent;
}

/* ---------------- O9: phase transfer deadlines ---------------- */

export type PhaseTransfer = { label: string; deadline: Date; flagFrom: Date; ifMovingSchool?: boolean };

/** The school year containing `now` starts on 1 September. */
const schoolYearStart = (now: Date) => new Date(Date.UTC(now.getUTCMonth() >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1, 8, 1));

/**
 * Regulation 18: a plan must be reviewed and amended by 15 February in the year of a phase transfer, or by
 * 31 March for a move from secondary school to post-16. The flag shows from 1 September of that school year.
 */
export function phaseTransfer(yearGroup: string | null | undefined, dateOfBirth: Date | null | undefined, now = new Date()): PhaseTransfer | null {
  const start = schoolYearStart(now);
  const y = start.getUTCFullYear() + 1;
  const feb = new Date(Date.UTC(y, 1, 15));
  const mar = new Date(Date.UTC(y, 2, 31));
  const yg = String(yearGroup ?? "").trim().toLowerCase();
  const n = yearNumber(yearGroup);
  if (/nursery|^n\d|pre-?school|early years/.test(yg)) {
    // Starts Reception next September if 4 by 31 August.
    const age = dateOfBirth ? ageYears(dateOfBirth, new Date(Date.UTC(y, 7, 31))) : 4;
    if (age >= 4) return { label: "Early years to school (Reception)", deadline: feb, flagFrom: start };
    return null;
  }
  if (n === 2) return { label: "Infant to junior school", deadline: feb, flagFrom: start, ifMovingSchool: true };
  if (n === 6) return { label: "Primary to secondary school", deadline: feb, flagFrom: start };
  if (n === 11) return { label: "Secondary school to post-16", deadline: mar, flagFrom: start };
  return null;
}

/** Nightly: once per school year, tell the SENCo about each pupil with a phase transfer this year. */
export async function phaseTransferAlerts(now = new Date()) {
  const plans = await prisma.ehcpVersion.findMany({ where: { status: "CURRENT" } });
  const pupils = await prisma.pupil.findMany({ where: { id: { in: [...new Set(plans.map((p) => p.pupilId))] }, status: "ACTIVE" } });
  const start = schoolYearStart(now);
  let sent = 0;
  for (const p of pupils) {
    const t = phaseTransfer(p.yearGroup, p.dateOfBirth, now);
    if (!t || now < t.flagFrom) continue;
    const already = await prisma.auditEvent.findFirst({ where: { action: "PHASE_TRANSFER_ALERTED", entityId: p.id, createdAt: { gte: start } } });
    if (already) continue;
    const leads = await prisma.user.findMany({ where: { organisationId: p.tenantId, role: { in: ["SENCO", "HEADTEACHER"] }, accessRevokedAt: null } });
    await notify(leads.map((l) => l.id), "statutory", `Phase transfer this year (${t.label}). The amended plan must name the new setting by ${t.deadline.toLocaleDateString("en-GB")}.`, `/app/pupils/${p.id}`);
    await writeAudit({ tenantId: p.tenantId, actorId: null, actorRole: null, action: "PHASE_TRANSFER_ALERTED", entityType: "Pupil", entityId: p.id, after: { label: t.label, deadline: t.deadline } });
    sent++;
  }
  return sent;
}

/* ---------------- O10: early review requests ---------------- */

export async function requestEarlyReview(user: SessionUser, pupilId: string, tenantId: string, reason: string) {
  const r = await prisma.earlyReviewRequest.create({ data: { pupilId, tenantId, requestedById: user.id, requesterRole: user.role, reason, status: "OPEN", createdAt: new Date() } });
  const school = await prisma.organisation.findUnique({ where: { id: tenantId } });
  const la = school?.laId ? await prisma.user.findMany({ where: { organisationId: school.laId, role: { in: ["LA_USER", "LA_ADMIN"] }, accessRevokedAt: null } }) : [];
  const leads = await prisma.user.findMany({ where: { organisationId: tenantId, role: { in: ["SENCO", "HEADTEACHER"] }, accessRevokedAt: null } });
  await notify([...la, ...leads].filter((x) => x.id !== user.id).map((x) => x.id), "review", "An early review of an EHC plan has been asked for", `/app/pupils/${pupilId}`);
  await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "EARLY_REVIEW_REQUESTED", entityType: "EarlyReviewRequest", entityId: r.id });
  return r;
}

/**
 * The council decides. Where the council is not on eSEND, the school's SENCo or head records the
 * council's decision as reported to them (the audit shows who recorded it).
 */
export async function decideEarlyReview(user: SessionUser, id: string, agreed: boolean, note: string, meetingDate?: Date) {
  const r = await prisma.earlyReviewRequest.findUnique({ where: { id } });
  if (!r) throw new AuthzError("NOT_FOUND", 404);
  const school = await prisma.organisation.findUnique({ where: { id: r.tenantId } });
  const la = ["LA_USER", "LA_ADMIN"].includes(user.role) && !!school?.laId && school.laId === user.organisationId;
  const lead = ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === r.tenantId;
  if (!la && !lead) throw new AuthzError("FORBIDDEN", 403);
  if (r.status !== "OPEN") throw new AuthzError("ALREADY_DECIDED", 409);
  if (!note.trim()) throw new AuthzError("REASON_REQUIRED", 400);
  let reviewPackId: string | null = null;
  if (agreed) {
    if (!meetingDate || Number.isNaN(meetingDate.getTime())) throw new AuthzError("MEETING_DATE_REQUIRED", 400);
    const { createReviewPack } = await import("./reviews");
    const pack = await createReviewPack({ pupilId: r.pupilId, tenantId: r.tenantId, meetingDate, createdById: user.id });
    await prisma.reviewPack.update({ where: { id: pack.id }, data: { earlyReviewRequestId: r.id } });
    reviewPackId = pack.id;
  }
  const updated = await prisma.earlyReviewRequest.update({ where: { id }, data: { status: agreed ? "AGREED" : "REFUSED", decidedById: user.id, decisionNote: note.slice(0, 2000), decidedAt: new Date(), reviewPackId } });
  await notify([r.requestedById], "decision", agreed ? "An early review has been agreed" : "An early review was not agreed. The reasons are on the child's page.", `/app/pupils/${r.pupilId}`);
  await writeAudit({ tenantId: r.tenantId, actorId: user.id, actorRole: user.role, action: agreed ? "EARLY_REVIEW_AGREED" : "EARLY_REVIEW_REFUSED", entityType: "EarlyReviewRequest", entityId: id, after: { recordedFor: la ? "LA" : "LA_AS_REPORTED_TO_SCHOOL" } });
  return updated;
}

/* ---------------- O11: outcome comparison ---------------- */

type SnapOutcome = { ref: string; wording?: string; latestRating?: string | null; evidence?: string | null };

/** Each outcome at this review beside the last one (from the frozen packs), with the evidence named. */
export async function outcomeComparison(packId: string) {
  const pack = await prisma.reviewPack.findUniqueOrThrow({ where: { id: packId } });
  const earlier = (await prisma.reviewPack.findMany({ where: { pupilId: pack.pupilId } }))
    .filter((p) => p.id !== pack.id && p.frozenAt && p.meetingDate && pack.meetingDate && p.meetingDate < pack.meetingDate)
    .sort((a, b) => b.meetingDate!.getTime() - a.meetingDate!.getTime())[0];
  const outs = (p: typeof pack | undefined) => ((p?.snapshotJson as { outcomes?: SnapOutcome[] } | null)?.outcomes ?? []) as SnapOutcome[];
  const now = outs(pack);
  const then = outs(earlier);
  const label = (o?: SnapOutcome) => (!o ? "Not in the last review" : o.latestRating == null ? "Not rated" : ratingLabel(o.latestRating));
  return {
    lastReviewDate: earlier?.meetingDate ?? null,
    rows: now.map((o) => {
      const t = then.find((x) => x.ref === o.ref);
      return { itemRef: o.ref, wording: o.wording ?? "", now: label(o), nowEvidence: o.evidence ?? null, last: label(t), lastEvidence: t?.evidence ?? null };
    }),
  };
}

/* ---------------- O12: neutral calendar invitation ---------------- */

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** An .ics file with a neutral title: no child's name, no diagnosis (calendars are widely shared). */
export function meetingIcs(pack: { id: string; meetingDate: Date; meetingLink?: string | null; meetingLocation?: string | null }, minutes = 60) {
  const end = new Date(pack.meetingDate.getTime() + minutes * 60_000);
  const esc = (s: string) => s.replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//eSEND//Review//EN",
    "BEGIN:VEVENT",
    `UID:review-${pack.id}@esend`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(pack.meetingDate)}`,
    `DTEND:${icsDate(end)}`,
    "SUMMARY:Review meeting",
    pack.meetingLocation ? `LOCATION:${esc(pack.meetingLocation)}` : "",
    `DESCRIPTION:${esc(`Details are in eSEND.${pack.meetingLink ? ` Join: ${pack.meetingLink}` : ""}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}
