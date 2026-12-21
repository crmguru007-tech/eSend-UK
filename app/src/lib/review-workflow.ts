import type { Prisma, ReviewInvitation, ReviewPack } from "@prisma/client";
import { addWeeks } from "date-fns";
import { prisma } from "./db";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { cleanText } from "./input";
import { addWorkingDays } from "./request-rules";
import { freezePack } from "./reviews";
import { INVITE_CATEGORIES, requiredFor } from "./review-statutory";
import { yearNumber } from "./review-rules";

/**
 * 360 feedback (video 6): the annual review, following regulation 20 of the SEND Regulations 2014.
 *
 *  - Five parties must be invited: the parent (or young person), the setting, the council's SEN officer, a
 *    health professional and a council social care officer. These are duties to invite and to seek advice,
 *    not to secure attendance, so invited, advice and attended are tracked separately.
 *  - Advice is requested about six weeks before the meeting, so there is time to chase before the pack
 *    goes out two weeks before. A "not known to service" or no reply is recorded and said in the pack.
 *  - The pack is built from what came in, with a checklist of what is missing. Before it goes out someone
 *    confirms it was checked for what must not be shared; then a dated version is locked, who received it is
 *    logged, and anything late is issued as a marked addendum.
 *  - The meeting notes (a working record, taken by the note-taker for that review) and the report (the
 *    statutory document) are separate. The SENCo drafts the report, the family and professionals may comment
 *    for three working days (comments never change it), the headteacher or their delegate signs it off, and
 *    it is locked when sent. Later corrections become a new version.
 */
export const REQUEST_ADVICE_WEEKS_BEFORE = 6;
export const ADVICE_DUE_WEEKS_BEFORE = 3;
export const COMMENT_WINDOW_WORKING_DAYS = 3;

export const ADVICE_STATUSES = ["NOT_REQUESTED", "REQUESTED", "RECEIVED", "NIL_RETURN", "NOT_KNOWN"] as const;
export const ADVICE_LABELS: Record<string, string> = {
  NOT_REQUESTED: "Not asked yet",
  REQUESTED: "Requested",
  OVERDUE: "Overdue",
  RECEIVED: "Received",
  NIL_RETURN: "Asked, no reply (nil return)",
  NOT_KNOWN: "Not known to the service",
};
export const ATTENDANCE = { ATTENDED: "Attended", SENT_APOLOGIES: "Sent apologies (advice only)", DID_NOT_ATTEND: "Did not attend" } as const;
export const VIEWS_FORMATS = { SYMBOLS: "Symbols", AUDIO: "Audio", SCRIBED: "Scribed by an adult", DRAWING: "Drawing", WRITTEN: "Written by the child", CONVERSATION: "Supported conversation", OTHER: "Other" } as const;

const LEADS = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"];
const leads = (user: SessionUser, pack: Pick<ReviewPack, "tenantId">) => LEADS.includes(user.role) && user.organisationId === pack.tenantId;

async function packOr404(packId: string) {
  const pack = await prisma.reviewPack.findUnique({ where: { id: String(packId || "") } });
  if (!pack) throw new AuthzError("NOT_FOUND", 404);
  return pack;
}

/** The advice status with OVERDUE worked out. Pure. */
export function adviceState(i: Pick<ReviewInvitation, "adviceStatus" | "adviceDueBy">, now = new Date()) {
  if (i.adviceStatus === "REQUESTED" && i.adviceDueBy && i.adviceDueBy < now) return "OVERDUE";
  return i.adviceStatus;
}

/** When advice should be asked for and when it is due, for a meeting date. Pure. */
export function adviceDates(meetingDate: Date) {
  return { requestBy: addWeeks(meetingDate, -REQUEST_ADVICE_WEEKS_BEFORE), dueBy: addWeeks(meetingDate, -ADVICE_DUE_WEEKS_BEFORE), circulateBy: addWeeks(meetingDate, -2) };
}

/** Ask every invitee who has not been asked yet for their advice and information. */
export async function requestAdvice(user: SessionUser, packId: string, now = new Date()) {
  const pack = await packOr404(packId);
  if (!leads(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.meetingDate) throw new AuthzError("MEETING_DATE_REQUIRED", 400);
  const { requestBy, dueBy } = adviceDates(pack.meetingDate);
  const due = dueBy > now ? dueBy : addWorkingDays(now, 5);
  const list = await prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id, adviceStatus: "NOT_REQUESTED" } });
  for (const i of list) await prisma.reviewInvitation.update({ where: { id: i.id }, data: { adviceStatus: "REQUESTED", adviceRequestedAt: now, adviceDueBy: due } });
  await notify(list.map((i) => i.userId), "review", `Please send your advice for an annual review by ${due.toLocaleDateString("en-GB")}`, `/app/pupils/${pack.pupilId}`);
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_ADVICE_REQUESTED", entityType: "ReviewPack", entityId: pack.id, after: { count: list.length, dueBy: due, lateRequest: now > requestBy } });
  return { requested: list.length, dueBy: due, lateRequest: now > requestBy };
}

/** Record advice received, a nil return or "not known to service" for one invitee. */
export async function recordAdvice(user: SessionUser, invitationId: string, status: unknown, note: unknown, now = new Date()) {
  const inv = await prisma.reviewInvitation.findUnique({ where: { id: String(invitationId || "") } });
  if (!inv) throw new AuthzError("NOT_FOUND", 404);
  const pack = await packOr404(inv.reviewPackId);
  if (!leads(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  if (!["RECEIVED", "NIL_RETURN", "NOT_KNOWN", "REQUESTED"].includes(String(status))) throw new AuthzError("INVALID_STATUS", 400);
  const updated = await prisma.reviewInvitation.update({
    where: { id: inv.id },
    data: { adviceStatus: String(status), adviceReceivedAt: status === "RECEIVED" || status === "NOT_KNOWN" || status === "NIL_RETURN" ? now : null, adviceNote: cleanText(note, 500) },
  });
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_ADVICE_RECORDED", entityType: "ReviewInvitation", entityId: inv.id, after: { status } });
  return updated;
}

/** After the meeting: who attended. Separate from being invited and giving advice. */
export async function recordAttendance(user: SessionUser, invitationId: string, attendance: unknown) {
  const inv = await prisma.reviewInvitation.findUnique({ where: { id: String(invitationId || "") } });
  if (!inv) throw new AuthzError("NOT_FOUND", 404);
  const pack = await packOr404(inv.reviewPackId);
  if (!leads(user, pack) && pack.noteTakerUserId !== user.id) throw new AuthzError("FORBIDDEN", 403);
  if (!(String(attendance) in ATTENDANCE)) throw new AuthzError("INVALID_ATTENDANCE", 400);
  return prisma.reviewInvitation.update({ where: { id: inv.id }, data: { attendance: String(attendance) } });
}

/** What the five statutory invitees and everyone else stand at. */
export async function inviteeTracker(packId: string, rightsHolder: string | null, now = new Date()) {
  const invitations = await prisma.reviewInvitation.findMany({ where: { reviewPackId: packId } });
  const required = requiredFor(rightsHolder);
  return {
    required: required.map((c) => ({ category: c, label: INVITE_CATEGORIES[c], present: invitations.some((i) => i.category === c) })),
    rows: invitations.map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      categoryLabel: INVITE_CATEGORIES[i.category as keyof typeof INVITE_CATEGORIES] ?? i.category,
      statutory: (required as string[]).includes(i.category),
      invited: Boolean(i.sentAt),
      invitedAt: i.sentAt,
      advice: adviceState(i, now),
      adviceLabel: ADVICE_LABELS[adviceState(i, now)] ?? i.adviceStatus,
      adviceDueBy: i.adviceDueBy,
      adviceNote: i.adviceNote,
      attendance: i.attendance,
    })),
  };
}

export type ChecklistItem = { key: string; label: string; group: "MUST" | "NORMAL" | "IF_RELEVANT"; status: "PRESENT" | "MISSING" | "SAY_IN_PACK" | "NOT_APPLICABLE"; note?: string };

/** The pack checklist, built from contributions, invitations and the record. */
export async function packChecklist(packId: string, now = new Date()): Promise<ChecklistItem[]> {
  const pack = await prisma.reviewPack.findUniqueOrThrow({ where: { id: packId }, include: { contributions: true } });
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
  const [invitations, questionnaires, plan, about, voices, ratings, attainment, files, earlier] = await Promise.all([
    prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id } }),
    prisma.reviewQuestionnaire.findMany({ where: { reviewPackId: pack.id } }),
    prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } }),
    prisma.aboutMeProfile.findUnique({ where: { pupilId: pupil.id } }),
    prisma.pupilVoice.count({ where: { pupilId: pupil.id, approvalStatus: "APPROVED" } }),
    prisma.outcome.findMany({ where: { pupilId: pupil.id }, select: { id: true } }).then((os) => (os.length ? prisma.outcomeRating.count({ where: { status: "APPROVED", outcomeId: { in: os.map((o) => o.id) } } }) : 0)),
    prisma.attainmentSummary.findUnique({ where: { pupilId: pupil.id } }),
    prisma.attachment.findMany({ where: { pupilId: pupil.id, kind: "EVIDENCE", hiddenAt: null }, select: { docType: true, sensitivity: true } }),
    prisma.reviewPack.findFirst({ where: { pupilId: pupil.id, id: { not: pack.id }, reportSentAt: { not: null } }, orderBy: { reportSentAt: "desc" } }),
  ]);
  const received = (kind: string) => pack.contributions.some((c) => c.kind === kind && c.status === "RECEIVED");
  const advice = (category: string): ChecklistItem["status"] => {
    const rows = invitations.filter((i) => i.category === category);
    if (rows.some((i) => i.adviceStatus === "RECEIVED")) return "PRESENT";
    if (rows.some((i) => i.adviceStatus === "NIL_RETURN" || i.adviceStatus === "NOT_KNOWN")) return "SAY_IN_PACK";
    return "MISSING";
  };
  const familyCat = pupil.rightsHolder === "YOUNG_PERSON" ? "YOUNG_PERSON" : "PARENT";
  const familyIn = received(familyCat === "PARENT" ? "PARENT" : "PUPIL") || questionnaires.some((q) => q.status === "RETURNED" && (familyCat === "PARENT" ? q.version === "PARENT" : q.version === "YOUNG_PERSON")) || advice(familyCat) === "PRESENT";
  const docs = new Set(files.filter((f) => f.sensitivity !== "S4").map((f) => f.docType));
  const year = yearNumber(pupil.yearGroup);
  const sections = ((plan?.extractedJson as { sections?: Record<string, string> } | null)?.sections ?? {}) as Record<string, string>;
  const item = (key: string, label: string, group: ChecklistItem["group"], status: ChecklistItem["status"], note?: string): ChecklistItem => ({ key, label, group, status, note });
  const sayIfMissing = (s: ChecklistItem["status"]) => (s === "SAY_IN_PACK" ? "Asked: say in the pack that no advice came, or that the child is not known to the service" : undefined);
  return [
    item("familyAdvice", familyCat === "PARENT" ? "Parent or carer's advice" : "The young person's advice", "MUST", familyIn ? "PRESENT" : advice(familyCat), sayIfMissing(advice(familyCat))),
    item("schoolReport", "School or setting's report", "MUST", received("SCHOOL") || advice("SETTING") === "PRESENT" ? "PRESENT" : advice("SETTING")),
    item("laAdvice", "Council SEN officer's advice", "MUST", advice("LA_SEN"), sayIfMissing(advice("LA_SEN"))),
    item("healthAdvice", "Health advice", "MUST", advice("HEALTH"), sayIfMissing(advice("HEALTH"))),
    item("socialCareAdvice", "Social care advice", "MUST", advice("SOCIAL_CARE"), sayIfMissing(advice("SOCIAL_CARE"))),
    item("invitation", "Invitation with date, time, venue or link, and the list of invitees", "NORMAL", pack.meetingDate && invitations.some((i) => i.sentAt) ? "PRESENT" : "MISSING"),
    item("plan", "The current EHC plan", "NORMAL", plan ? "PRESENT" : "MISSING"),
    item("childViews", "The child's views (one-page profile, symbols, audio or scribed)", "NORMAL", about?.body?.trim() || voices > 0 || received("PUPIL") ? "PRESENT" : "MISSING"),
    item("outcomes", "Progress against each outcome", "NORMAL", ratings > 0 ? "PRESENT" : "MISSING"),
    item("provision", "Provision delivered compared with Section F, and its impact", "NORMAL", plan ? "PRESENT" : "MISSING", "Built from the school's confirmed session records"),
    item("attainment", "Attainment, attendance and any exclusions", "NORMAL", pack.attendanceJson || attainment ? "PRESENT" : "MISSING"),
    item("lastReview", "Last review report, with progress on its actions", "NORMAL", earlier ? "PRESENT" : "NOT_APPLICABLE", earlier ? undefined : "No earlier review in eSEND"),
    item("reports", "Recent professional reports (EP, speech and language, OT)", "IF_RELEVANT", ["EP_REPORT", "SALT_REPORT", "OT_REPORT", "SPECIALIST_TEACHER"].some((d) => docs.has(d)) ? "PRESENT" : "NOT_APPLICABLE"),
    item("plans", "Individual healthcare plan, behaviour plan or risk assessment", "IF_RELEVANT", docs.has("HEALTHCARE_PLAN") || docs.has("BEHAVIOUR") ? "PRESENT" : "NOT_APPLICABLE"),
    item("pfa", "Preparing for adulthood and transition (from Year 9)", "IF_RELEVANT", year !== null && year >= 9 ? (pack.meetingRecordJson ? "PRESENT" : "MISSING") : "NOT_APPLICABLE"),
    item("budget", "Personal budget details", "IF_RELEVANT", sections.J?.trim() ? "PRESENT" : "NOT_APPLICABLE"),
    item("costedMap", "Costed provision map, if a funding change is sought", "IF_RELEVANT", docs.has("PROVISION_MAP") ? "PRESENT" : "NOT_APPLICABLE"),
    item("pep", "Personal education plan (looked-after child)", "IF_RELEVANT", pupil.lookedAfter ? (docs.has("OTHER") ? "PRESENT" : "MISSING") : "NOT_APPLICABLE"),
  ].map((x) => (x.status === "MISSING" && pack.meetingDate && now > addWeeks(pack.meetingDate, -2) && x.group === "MUST" ? { ...x, note: x.note ?? "Past the two-week deadline: chase, or say in the pack" } : x));
}

/**
 * Circulate: confirm the redaction and permissions check, lock a dated version, log who it went to.
 * Restricted safeguarding and location records are never in it (freezePack already leaves them out).
 */
export async function circulate(user: SessionUser, packId: string, b: Record<string, unknown>, now = new Date()) {
  const pack = await packOr404(packId);
  if (!leads(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  if (pack.status === "FROZEN") throw new AuthzError("ALREADY_CIRCULATED", 409);
  if (b.redactionChecked !== true) throw new AuthzError("REDACTION_CHECK_REQUIRED", 400);
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
  const checklist = await packChecklist(pack.id, now);
  const tracker = await inviteeTracker(pack.id, pupil.rightsHolder, now);
  await prisma.reviewPack.update({ where: { id: pack.id }, data: { redactionCheckedAt: now, redactionCheckedById: user.id } });
  const frozen = await freezePack(pack.id);
  const invitations = await prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id } });
  const contributions = await prisma.reviewContribution.findMany({ where: { reviewPackId: pack.id } });
  const ids = [...new Set([...invitations.map((i) => i.userId), ...contributions.map((c) => c.contributorUserId)].filter((x): x is string => Boolean(x)))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids }, accessRevokedAt: null }, select: { id: true, name: true, role: true } }) : [];
  const log = people.map((p) => ({ userId: p.id, name: p.name, role: p.role, at: now.toISOString() }));
  // The pack says what is missing, and who was asked but did not reply or does not know the child.
  const snapshot = {
    ...((frozen.snapshotJson ?? {}) as Record<string, unknown>),
    versionDate: now.toISOString(),
    statutoryAdvice: tracker.rows.filter((r) => r.statutory).map((r) => ({ who: r.name, category: r.categoryLabel, advice: r.adviceLabel, note: r.adviceNote })),
    checklist: checklist.filter((c) => c.status !== "NOT_APPLICABLE").map((c) => ({ item: c.label, status: c.status, note: c.note ?? null })),
  };
  const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { snapshotJson: snapshot as unknown as Prisma.InputJsonValue, circulatedToJson: log as unknown as Prisma.InputJsonValue } });
  await notify(people.map((p) => p.id), "review", "The annual review pack has been circulated", `/app/pupils/${pack.pupilId}`);
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_PACK_CIRCULATED", entityType: "ReviewPack", entityId: pack.id, after: { recipients: log.length, redactionChecked: true, missing: checklist.filter((c) => c.group === "MUST" && c.status === "MISSING").map((c) => c.key) } });
  return updated;
}

/** A contribution that arrives after circulation: kept as a marked addendum and sent to those who had the pack. */
export async function receiveAsAddendum(user: SessionUser, contributionId: string, text: string, now = new Date()) {
  const c = await prisma.reviewContribution.findUnique({ where: { id: contributionId } });
  if (!c) throw new AuthzError("NOT_FOUND", 404);
  const pack = await packOr404(c.reviewPackId);
  const updated = await prisma.reviewContribution.update({ where: { id: c.id }, data: { body: text, status: "RECEIVED", receivedAt: now, submittedById: user.id, addendum: true } });
  const log = (pack.circulatedToJson as { userId: string }[] | null) ?? [];
  await notify(log.map((l) => l.userId), "review", "A late document has been added to the review pack as an addendum", `/app/pupils/${pack.pupilId}`);
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_ADDENDUM_ADDED", entityType: "ReviewContribution", entityId: c.id });
  return updated;
}

/** The note-taker for this review: anyone at the school, or the council officer when the council runs it. */
export async function setNoteTaker(user: SessionUser, packId: string, userId: string) {
  const pack = await packOr404(packId);
  if (!leads(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  const person = await prisma.user.findUnique({ where: { id: String(userId || "") } });
  const school = await prisma.organisation.findUnique({ where: { id: pack.tenantId } });
  if (!person || person.accessRevokedAt || (person.organisationId !== pack.tenantId && person.organisationId !== school?.laId)) throw new AuthzError("INVALID_PERSON", 400);
  const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { noteTakerUserId: person.id } });
  if (person.id !== user.id) await notify([person.id], "review", "You are the note-taker for an annual review", `/app/pupils/${pack.pupilId}`);
  return updated;
}

/** Plain text of the meeting notes, as a starting point for the report. */
export function reportFromNotes(record: Record<string, unknown> | null | undefined) {
  if (!record) return "";
  const lines: string[] = [];
  const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v));
  for (const [k, v] of Object.entries(record)) {
    if (["recordedById"].includes(k)) continue;
    if (Array.isArray(v)) {
      lines.push(`${k}:`);
      for (const row of v) lines.push(`  - ${typeof row === "object" && row ? Object.values(row as Record<string, unknown>).map(s).filter(Boolean).join(" | ") : s(row)}`);
    } else if (v !== null && v !== undefined && v !== "") lines.push(`${k}: ${s(v)}`);
  }
  return lines.join("\n");
}

const mayDraft = (user: SessionUser, pack: ReviewPack) => (["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pack.tenantId) || pack.noteTakerUserId === user.id;
const maySignOff = (user: SessionUser, pack: ReviewPack) => (user.role === "HEADTEACHER" && user.organisationId === pack.tenantId) || pack.signOffDelegateId === user.id;

/** Draft (or redraft) the report. It starts from the notes; the notes themselves are never changed by it. */
export async function draftReport(user: SessionUser, packId: string, body: unknown) {
  const pack = await packOr404(packId);
  if (!mayDraft(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.heldAt) throw new AuthzError("MEETING_NOT_RECORDED", 409);
  if (pack.reportStatus === "SENT" || pack.reportSentAt) throw new AuthzError("REPORT_ALREADY_SENT", 409);
  const text = cleanText(body, 50_000) || reportFromNotes(pack.meetingRecordJson as Record<string, unknown> | null);
  return prisma.reviewPack.update({ where: { id: pack.id }, data: { reportBody: text, reportStatus: pack.reportStatus === "OUT_FOR_COMMENT" ? "OUT_FOR_COMMENT" : "DRAFT", signedOffAt: null, signedOffById: null } });
}

/** Who may comment: the family and everyone invited or asked to contribute who has an account. */
async function commenters(pack: ReviewPack) {
  const [links, invitations, contributions] = await Promise.all([
    prisma.parentPupilLink.findMany({ where: { pupilId: pack.pupilId } }),
    prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id } }),
    prisma.reviewContribution.findMany({ where: { reviewPackId: pack.id } }),
  ]);
  return new Set([...links.map((l) => l.parentUserId), ...invitations.map((i) => i.userId), ...contributions.map((c) => c.contributorUserId)].filter((x): x is string => Boolean(x)));
}

/** Open a short comment window (three working days). Comments sit alongside the report; they never change it. */
export async function openForComment(user: SessionUser, packId: string, now = new Date()) {
  const pack = await packOr404(packId);
  if (!mayDraft(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.reportBody) throw new AuthzError("REPORT_NOT_DRAFTED", 409);
  if (pack.reportSentAt) throw new AuthzError("REPORT_ALREADY_SENT", 409);
  const ends = addWorkingDays(now, COMMENT_WINDOW_WORKING_DAYS);
  const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { reportStatus: "OUT_FOR_COMMENT", commentWindowEndsAt: ends } });
  const who = [...(await commenters(pack))].filter((id) => id !== user.id);
  await notify(who, "review", `The draft review report is ready for your comments until ${ends.toLocaleDateString("en-GB")}`, `/app/pupils/${pack.pupilId}`);
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_REPORT_OUT_FOR_COMMENT", entityType: "ReviewPack", entityId: pack.id, after: { endsAt: ends, people: who.length } });
  return updated;
}

/** A comment on the draft (comment only). After the window it is still attached, marked late. */
export async function commentOnReport(user: SessionUser, packId: string, body: unknown, now = new Date()) {
  const pack = await packOr404(packId);
  if (!(await commenters(pack)).has(user.id)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.reportStatus || pack.reportStatus === "DRAFT") throw new AuthzError("NOT_OPEN_FOR_COMMENT", 409);
  const text = cleanText(body, 5000);
  if (!text) throw new AuthzError("BODY_REQUIRED", 400);
  const late = Boolean(pack.commentWindowEndsAt && now > pack.commentWindowEndsAt);
  const row = await prisma.reviewReportComment.create({ data: { reviewPackId: pack.id, pupilId: pack.pupilId, authorUserId: user.id, authorName: user.name, authorRole: user.role, body: text, late } });
  const sencos = await prisma.user.findMany({ where: { organisationId: pack.tenantId, role: "SENCO", accessRevokedAt: null }, select: { id: true } });
  await notify(sencos.map((s) => s.id), "review", "A comment has been added to a draft review report", `/app/pupils/${pack.pupilId}`);
  return row;
}

/** The headteacher names a delegate who may sign off this review's report. */
export async function setSignOffDelegate(user: SessionUser, packId: string, userId: string | null) {
  const pack = await packOr404(packId);
  if (!(user.role === "HEADTEACHER" && user.organisationId === pack.tenantId)) throw new AuthzError("FORBIDDEN", 403);
  if (userId) {
    const person = await prisma.user.findUnique({ where: { id: userId } });
    if (!person || person.organisationId !== pack.tenantId || person.accessRevokedAt) throw new AuthzError("INVALID_PERSON", 400);
  }
  return prisma.reviewPack.update({ where: { id: pack.id }, data: { signOffDelegateId: userId || null } });
}

/** Sign off. Only once the comment window has closed (comments that come later are attached as late). */
export async function signOffReport(user: SessionUser, packId: string, now = new Date()) {
  const pack = await packOr404(packId);
  if (!maySignOff(user, pack)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.reportBody) throw new AuthzError("REPORT_NOT_DRAFTED", 409);
  if (pack.reportSentAt) throw new AuthzError("REPORT_ALREADY_SENT", 409);
  if (pack.reportStatus !== "OUT_FOR_COMMENT") throw new AuthzError("NOT_SENT_FOR_COMMENT", 409);
  if (pack.commentWindowEndsAt && now < pack.commentWindowEndsAt) throw new AuthzError("COMMENT_WINDOW_OPEN", 409);
  const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { reportStatus: "SIGNED_OFF", signedOffById: user.id, signedOffAt: now } });
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_REPORT_SIGNED_OFF", entityType: "ReviewPack", entityId: pack.id });
  return updated;
}

/** Is the report ready to be sent? (Called by the existing send step.) */
export function readyToSend(pack: ReviewPack) {
  return pack.reportStatus === "SIGNED_OFF";
}

/** Lock on sending: time stamp, version 1. */
export function lockOnSend(pack: ReviewPack, now = new Date()): Prisma.ReviewPackUpdateInput {
  return { reportStatus: "SENT", reportLockedAt: now, reportVersion: Math.max(1, pack.reportVersion || 0) };
}

/** A correction after sending becomes a new version; the earlier one is kept and everyone is told. */
export async function correctReport(user: SessionUser, packId: string, body: unknown, why: unknown, now = new Date()) {
  const pack = await packOr404(packId);
  if (!maySignOff(user, pack) && !(user.role === "SENCO" && user.organisationId === pack.tenantId)) throw new AuthzError("FORBIDDEN", 403);
  if (!pack.reportSentAt) throw new AuthzError("REPORT_NOT_SENT", 409);
  const text = cleanText(body, 50_000);
  const reason = cleanText(why, 500);
  if (!text || !reason) throw new AuthzError("BODY_AND_REASON_REQUIRED", 400);
  const versions = ((pack.reportVersionsJson as unknown[] | null) ?? []).concat([{ version: pack.reportVersion, body: pack.reportBody, lockedAt: pack.reportLockedAt }]);
  const updated = await prisma.reviewPack.update({
    where: { id: pack.id },
    data: { reportBody: text, reportVersion: (pack.reportVersion || 1) + 1, reportLockedAt: now, reportVersionsJson: versions.map((v, i) => (i === versions.length - 1 ? { ...(v as object), correctedBecause: reason } : v)) as unknown as Prisma.InputJsonValue },
  });
  const recipients = (pack.reportRecipientsJson as { id?: string }[] | null) ?? [];
  await notify([...(await commenters(pack)), ...recipients.map((r) => r.id)], "review", "A corrected version of a review report has been issued", `/app/pupils/${pack.pupilId}`);
  await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_REPORT_CORRECTED", entityType: "ReviewPack", entityId: pack.id, after: { version: updated.reportVersion, reason } });
  return updated;
}

/** Everything the workflow panel needs, cut to what this person may see. */
export async function workflowView(user: SessionUser, packId: string, now = new Date()) {
  const pack = await packOr404(packId);
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
  const lead = leads(user, pack);
  const commenter = (await commenters(pack)).has(user.id);
  if (!lead && !commenter && pack.noteTakerUserId !== user.id && pack.signOffDelegateId !== user.id) throw new AuthzError("FORBIDDEN", 403);
  const comments = await prisma.reviewReportComment.findMany({ where: { reviewPackId: pack.id }, orderBy: { createdAt: "asc" } });
  const staff = lead ? await prisma.user.findMany({ where: { organisationId: pack.tenantId, accessRevokedAt: null, role: { in: ["SENCO", "HEADTEACHER", "TEACHER", "TA", "SCHOOL_ADMIN"] } }, select: { id: true, name: true, role: true } }) : [];
  const contributions = lead ? await prisma.reviewContribution.findMany({ where: { reviewPackId: pack.id } }) : [];
  return {
    lead,
    isNoteTaker: pack.noteTakerUserId === user.id,
    canSignOff: maySignOff(user, pack),
    canDraft: mayDraft(user, pack),
    canComment: commenter && Boolean(pack.reportStatus && pack.reportStatus !== "DRAFT"),
    dates: pack.meetingDate ? adviceDates(pack.meetingDate) : null,
    tracker: lead ? await inviteeTracker(pack.id, pupil.rightsHolder, now) : null,
    checklist: lead ? await packChecklist(pack.id, now) : null,
    addenda: contributions.filter((c) => c.addendum).map((c) => ({ id: c.id, from: c.contributor, receivedAt: c.receivedAt })),
    childViews: contributions.filter((c) => c.kind === "PUPIL").map((c) => ({ id: c.id, from: c.contributor, viewsFormat: c.viewsFormat, howGathered: c.howGathered, status: c.status })),
    circulated: pack.status === "FROZEN" ? { at: pack.frozenAt, redactionCheckedAt: pack.redactionCheckedAt, to: (pack.circulatedToJson as { name: string; role: string }[] | null) ?? [] } : null,
    noteTakerUserId: pack.noteTakerUserId,
    staff,
    report: {
      status: pack.reportStatus,
      body: lead || pack.noteTakerUserId === user.id || maySignOff(user, pack) || (commenter && pack.reportStatus && pack.reportStatus !== "DRAFT") ? pack.reportBody : null,
      commentWindowEndsAt: pack.commentWindowEndsAt,
      signedOffAt: pack.signedOffAt,
      lockedAt: pack.reportLockedAt,
      version: pack.reportVersion,
      signOffDelegateId: pack.signOffDelegateId,
      heldAt: pack.heldAt,
      sentAt: pack.reportSentAt,
    },
    comments: lead || maySignOff(user, pack) ? comments : comments.filter((c) => c.authorUserId === user.id),
  };
}

/** The child's views: their own format and how they were gathered (on the PUPIL contribution). */
export async function setChildViewsFormat(user: SessionUser, contributionId: string, format: unknown, howGathered: unknown) {
  const c = await prisma.reviewContribution.findUnique({ where: { id: String(contributionId || "") } });
  if (!c || c.kind !== "PUPIL") throw new AuthzError("NOT_FOUND", 404);
  const pack = await packOr404(c.reviewPackId);
  if (!leads(user, pack) && c.contributorUserId !== user.id) throw new AuthzError("FORBIDDEN", 403);
  if (!(String(format) in VIEWS_FORMATS)) throw new AuthzError("INVALID_FORMAT", 400);
  const how = cleanText(howGathered, 1000);
  if (!how) throw new AuthzError("HOW_GATHERED_REQUIRED", 400);
  return prisma.reviewContribution.update({ where: { id: c.id }, data: { viewsFormat: String(format), howGathered: how } });
}
