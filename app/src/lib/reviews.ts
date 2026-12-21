import { isPrivateStaffNote } from "./staff-notes";
import { addDays, addWeeks } from "date-fns";
import type { Prisma } from "@prisma/client";
import { pfaDue } from "./outcome-progress";
import { prisma } from "./db";
import { DEFAULTS, getSettings, type Settings } from "./settings";
import { reasonLabel } from "./delivery-reasons";
import { deliveryRates } from "./delivery-rate";
import { ageYears } from "./pupils";
import { answerLines, VERSION_LABELS, type QuestionnaireVersion } from "./review-questionnaire";

/**
 * Default review timescales. These are placeholders until the statutory settings are agreed (I4, Q13):
 * the app shows them as dates to plan around, never as a finding that a duty was breached.
 */
export function computeStatutoryDates(meetingDate: Date, s: Pick<Settings, "reviewCirculateWeeksBefore" | "reviewSchoolReportWeeksAfter" | "reviewLaDecisionWeeksAfter"> = DEFAULTS) {
  return {
    circulateBy: addWeeks(meetingDate, -s.reviewCirculateWeeksBefore),
    schoolReportBy: addWeeks(meetingDate, s.reviewSchoolReportWeeksAfter),
    laDecisionBy: addWeeks(meetingDate, s.reviewLaDecisionWeeksAfter),
  };
}

/** Shown as neutral information beside the decision letter date (I6); not legal advice. */
export function computeAppealDeadline(decisionLetterDate: Date) {
  return addDays(decisionLetterDate, 60);
}

export async function createReviewPack(params: { pupilId: string; tenantId: string; meetingDate: Date; createdById?: string }) {
  return prisma.reviewPack.create({
    data: {
      pupilId: params.pupilId,
      tenantId: params.tenantId,
      meetingDate: params.meetingDate,
      ...computeStatutoryDates(params.meetingDate, await getSettings(params.tenantId)),
      status: "DRAFT",
      createdById: params.createdById,
    },
  });
}

const PUBLISHED = ["APPROVED", "AUTO_PUBLISHED"] as const;

/**
 * Assemble the pack from approved records only (I1): current plan provision with delivery against it,
 * outcomes with their latest approved rating, approved notes for the meeting, About Me, and contributions.
 */
export async function assemblePack(pupilId: string, since?: Date) {
  const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId, status: "CURRENT" } });
  const [pupil, provisions, outcomes, deliveries, observations, about] = await Promise.all([
    prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } }),
    plan ? prisma.provisionItem.findMany({ where: { pupilId, planVersionId: plan.id } }) : [],
    plan ? prisma.outcome.findMany({ where: { pupilId, planVersionId: plan.id } }) : [],
    prisma.deliveryRecord.findMany({ where: { pupilId, approvalStatus: { in: [...PUBLISHED] }, ...(since ? { occurredAt: { gte: since } } : {}) } }),
    prisma.observation.findMany({ where: { pupilId, approvalStatus: "APPROVED", audience: { in: ["PARENT", "LA", "STAFF"] } } }),
    prisma.aboutMeProfile.findUnique({ where: { pupilId } }),
  ]);
  const voice = await prisma.pupilVoice.findMany({ where: { pupilId, approvalStatus: "APPROVED", ...(since ? { createdAt: { gte: since } } : {}) } });
  const ratings = outcomes.length
    ? await prisma.outcomeRating.findMany({ where: { outcomeId: { in: outcomes.map((o) => o.id) }, status: "APPROVED" } })
    : [];
  // N4/O5: delivered against expected over the review period (approved records only).
  const rates = await deliveryRates(pupilId, plan?.id ?? null, { publishedOnly: true, from: since ?? addWeeks(new Date(), -52) });
  const rateFor = new Map(rates.items.map((r) => [r.provisionItemId, r]));
  const gaps = await prisma.expectedSession.count({ where: { pupilId, status: "NO_RECORD", endsAt: { lt: new Date() } } });

  return {
    pupil: { name: pupil.preferredName || pupil.legalName, yearGroup: pupil.yearGroup ?? null },
    plan: plan ? { version: plan.versionNumber, issueDate: plan.issueDate, localAuthority: plan.localAuthority } : null,
    pfaDue: pfaDue(pupil.yearGroup, pupil.dateOfBirth ? ageYears(pupil.dateOfBirth) : 0),
    aboutMe: about?.body ?? null,
    provision: provisions.map((p) => {
      const mine = deliveries.filter((d) => d.provisionItemId === p.id);
      const notDelivered = mine.filter((d) => d.status !== "DELIVERED");
      const rate = rateFor.get(p.id);
      return {
        ref: p.itemRef,
        wording: p.wordingAsIssued,
        frequency: p.frequencyText,
        schoolOnly: p.isSchoolOnly,
        delivered: mine.filter((d) => d.status === "DELIVERED").length,
        notDelivered: notDelivered.length,
        reasons: [...new Set(notDelivered.map((d) => reasonLabel(d.reason)).filter(Boolean))],
        expected: rate?.expected ?? null,
        percent: rate?.percent ?? null,
        rateText: rate ? rate.text : null,
        gapGroups: rate ? rate.gaps.map((g) => `${g.label}: ${g.count}`) : [],
      };
    }),
    outcomes: outcomes.map((o) => {
      const latest = ratings.filter((r) => r.outcomeId === o.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      return {
        ref: o.itemRef,
        wording: o.wording,
        baseline: o.baseline,
        target: o.target,
        latestRating: latest?.rating ?? null,
        evidence: latest?.evidenceRef ?? null,
        // N11 and N13: the child's own view beside the adults' rating, and PfA areas.
        childViews: voice.filter((v) => v.outcomeId === o.id).map((v) => ({ at: v.createdAt, body: v.body, helpedBy: v.helpedBy })),
        pfaTags: (o.pfaTagsJson as string[] | null) ?? [],
      };
    }),
    // Q1/R2: restricted notes (safeguarding, location) never go into the pack; mental health notes go in as their summary.
    observations: observations
      .filter((o) => o.sensitivity !== "S4" && o.sensitivity !== "S5")
      // 360 feedback (video 3): notes by teaching assistants and teachers stay between them and the SENCo.
      .filter((o) => !isPrivateStaffNote(o.authorRole))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 30)
      .map((o) => ({ at: o.createdAt, body: o.sensitivity === "S2_MH" ? `Summary: ${o.summary ?? "(no summary)"}` : o.body })),
    unrecordedSessions: gaps,
    pupilVoice: voice
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((v) => ({ at: v.createdAt, body: v.body, method: v.method, helpedBy: v.helpedBy })),
  };
}

/** Freeze the pack when it is circulated (I3): everyone then works from the same snapshot. */
export async function freezePack(packId: string) {
  const pack = await prisma.reviewPack.findUniqueOrThrow({ where: { id: packId }, include: { contributions: true } });
  if (pack.status === "FROZEN") return pack;
  const since = addWeeks(pack.meetingDate ?? new Date(), -52);
  const snapshot = {
    ...(await assemblePack(pack.pupilId, since)),
    meetingDate: pack.meetingDate,
    attendance: pack.attendanceJson ?? null,
    questionnaires: await questionnaireSnapshot(pack.id),
    contributions: pack.contributions
      .filter((c) => c.status === "RECEIVED")
      .map((c) => ({ from: c.contributor, kind: c.kind, receivedAt: c.receivedAt, body: c.body })),
    outstanding: pack.contributions.filter((c) => c.status !== "RECEIVED").map((c) => c.contributor),
    frozenAt: new Date().toISOString(),
    label: "Review pack: school record, built from approved entries. It does not change the EHCP.",
  };
  return prisma.reviewPack.update({
    where: { id: packId },
    data: { status: "FROZEN", frozenAt: new Date(), snapshotJson: snapshot as unknown as Prisma.InputJsonValue },
  });
}

/**
 * O4: send the questionnaires with the review invitation: the parent version to each linked parent, the
 * young person version to a pupil account aged 16 or over (child version if younger), and otherwise one
 * child version for the school to complete with the child. Returns the accounts to tell.
 */
export async function sendQuestionnaires(pack: { id: string; pupilId: string; tenantId: string }) {
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
  const links = await prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id } });
  const users = links.length ? await prisma.user.findMany({ where: { id: { in: links.map((l) => l.parentUserId) }, accessRevokedAt: null } }) : [];
  const age = pupil.dateOfBirth ? ageYears(pupil.dateOfBirth) : 0;
  const rows: { version: QuestionnaireVersion; respondentUserId: string | null; respondentLabel: string }[] = [];
  for (const u of users) {
    if (u.role === "PUPIL") rows.push({ version: age >= 16 ? "YOUNG_PERSON" : "CHILD", respondentUserId: u.id, respondentLabel: u.name });
    else if (u.role === "PARENT") rows.push({ version: "PARENT", respondentUserId: u.id, respondentLabel: u.name });
  }
  if (!rows.some((r) => r.version !== "PARENT")) rows.push({ version: age >= 16 ? "YOUNG_PERSON" : "CHILD", respondentUserId: null, respondentLabel: `${pupil.preferredName || pupil.legalName} (with school staff)` });
  for (const r of rows) await prisma.reviewQuestionnaire.create({ data: { reviewPackId: pack.id, pupilId: pupil.id, tenantId: pack.tenantId, status: "SENT", ...r } });
  return rows.map((r) => r.respondentUserId).filter((x): x is string => Boolean(x));
}

/** Questionnaire answers for the pack, attributed (O4). */
async function questionnaireSnapshot(packId: string) {
  const qs = await prisma.reviewQuestionnaire.findMany({ where: { reviewPackId: packId } });
  return qs.map((q) => ({
    title: VERSION_LABELS[q.version as QuestionnaireVersion] ?? q.version,
    from: q.respondentLabel,
    returnedAt: q.returnedAt,
    helpedBy: q.helpedBy,
    childAgrees: q.childAgrees,
    lines: q.status === "RETURNED" && q.answersJson ? answerLines(q.version as QuestionnaireVersion, q.answersJson as Record<string, string | number>) : [],
  }));
}

/** Mark contributions past their deadline as overdue (I7). */
export async function refreshContributionStatuses(packId: string, now = new Date()) {
  await prisma.reviewContribution.updateMany({
    where: { reviewPackId: packId, status: "OUTSTANDING", dueDate: { lt: now } },
    data: { status: "OVERDUE" },
  });
}
