import { addMonths, addWeeks, differenceInYears } from "date-fns";
import type { Prisma, ReviewPack } from "@prisma/client";
import { prisma } from "./db";
import { DEFAULTS, getSettings, type Settings } from "./settings";
import { displayName } from "./pupils";
import type { MeetingRecord } from "./review-rules";

export * from "./review-rules";

/**
 * Annual reviews to the statutory process (epic O):
 *  - O1 tracker: when each plan's next review is due, and where each review has got to;
 *  - O6 meeting record: who attended, views, progress, provision, and the recommendation;
 *  - O7 review report: sent to the LA and everyone invited within the set weeks of the meeting;
 *  - O8 LA decision: maintain, amend or cease, recorded by an LA officer with decision rights.
 * Dates are shown as planning dates. No screen says a duty was breached.
 */

export type ReviewStage = "PREPARING" | "CIRCULATED" | "HELD" | "REPORTED" | "DECIDED";
export const STAGE_LABELS: Record<ReviewStage, string> = {
  PREPARING: "Being prepared",
  CIRCULATED: "Pack circulated",
  HELD: "Meeting held",
  REPORTED: "Report sent to the LA",
  DECIDED: "LA has decided",
};

export function reviewStage(p: Pick<ReviewPack, "status" | "heldAt" | "reportSentAt" | "laDecision">): ReviewStage {
  if (p.laDecision) return "DECIDED";
  if (p.reportSentAt) return "REPORTED";
  if (p.heldAt) return "HELD";
  return p.status === "FROZEN" ? "CIRCULATED" : "PREPARING";
}

/** Report due (O7) and LA decision due (O8), counted from the meeting actually held. */
export function afterMeetingDates(heldAt: Date, s: Pick<Settings, "reviewSchoolReportWeeksAfter" | "reviewLaDecisionWeeksAfter"> = DEFAULTS) {
  return { reportDue: addWeeks(heldAt, s.reviewSchoolReportWeeksAfter), decisionDue: addWeeks(heldAt, s.reviewLaDecisionWeeksAfter) };
}

/**
 * O1: next review due. Twelve months from the plan's first issue, then twelve months from the last
 * review meeting held. For a child under 5 on that date, the school's under-5 setting applies instead.
 */
export function nextReviewDue(p: { firstIssue: Date | null; lastHeld: Date | null; dateOfBirth: Date }, s: Pick<Settings, "reviewMonthsUnder5"> = DEFAULTS): Date | null {
  const base = p.lastHeld ?? p.firstIssue;
  if (!base) return null;
  const under5 = differenceInYears(base, p.dateOfBirth) < 5;
  return addMonths(base, under5 ? s.reviewMonthsUnder5 : 12);
}

export const TRACKER_WEEKS_AHEAD = 12;

export type TrackerRow = {
  pupilId: string;
  pupilName: string;
  yearGroup: string | null;
  schoolId: string;
  dueBy: Date | null;
  /** Latest review in progress or last decided. */
  packId: string | null;
  meetingDate: Date | null;
  stage: ReviewStage | "NOT_SET_UP";
  reportDue: Date | null;
  decisionDue: Date | null;
  decision: string | null;
  flags: string[];
};

/** Rows for every active pupil with a plan in force at the given schools (O1). */
export async function reviewTracker(schoolIds: string[], now = new Date(), excludePupilIds: string[] = []): Promise<TrackerRow[]> {
  if (!schoolIds.length) return [];
  const pupils = (await prisma.pupil.findMany({ where: { tenantId: { in: schoolIds }, status: "ACTIVE" } })).filter((p) => !excludePupilIds.includes(p.id));
  if (!pupils.length) return [];
  const ids = pupils.map((p) => p.id);
  const [plans, packs] = await Promise.all([
    prisma.ehcpVersion.findMany({ where: { pupilId: { in: ids } } }),
    prisma.reviewPack.findMany({ where: { pupilId: { in: ids } } }),
  ]);
  const settingsBySchool = new Map<string, Settings>();
  for (const id of new Set(pupils.map((p) => p.tenantId))) settingsBySchool.set(id, await getSettings(id));
  const rows: TrackerRow[] = [];
  for (const pupil of pupils) {
    const mine = plans.filter((v) => v.pupilId === pupil.id);
    if (!mine.some((v) => v.status === "CURRENT")) continue;
    const s = settingsBySchool.get(pupil.tenantId) ?? DEFAULTS;
    const issued = mine.map((v) => v.issueDate ?? v.planStartDate ?? v.effectiveDate ?? v.importedAt).filter((d): d is Date => Boolean(d)).sort((a, b) => a.getTime() - b.getTime());
    const reviews = packs.filter((r) => r.pupilId === pupil.id).sort((a, b) => (b.meetingDate?.getTime() ?? 0) - (a.meetingDate?.getTime() ?? 0));
    const held = reviews.filter((r) => r.heldAt).map((r) => r.heldAt!).sort((a, b) => b.getTime() - a.getTime());
    const dueBy = nextReviewDue({ firstIssue: issued[0] ?? null, lastHeld: held[0] ?? null, dateOfBirth: pupil.dateOfBirth }, s);
    const open = reviews.find((r) => !r.laDecision) ?? reviews[0] ?? null;
    const stage = open ? reviewStage(open) : "NOT_SET_UP";
    const after = open?.heldAt ? afterMeetingDates(open.heldAt, s) : null;
    const flags: string[] = [];
    const nextMeetingSet = reviews.some((r) => !r.heldAt && r.meetingDate);
    if (dueBy && !nextMeetingSet && (stage === "NOT_SET_UP" || stage === "DECIDED")) {
      if (dueBy < now) flags.push("Past the review date and no meeting set");
      else if (dueBy <= addWeeks(now, TRACKER_WEEKS_AHEAD)) flags.push("Review due soon and no meeting set");
    }
    if (open?.meetingDate && !open.heldAt && dueBy && open.meetingDate > dueBy) flags.push("Meeting is set after the review date");
    if (stage === "HELD" && after && after.reportDue < now) flags.push("Report not yet sent and its date has passed");
    if (stage === "REPORTED" && after && after.decisionDue < now) flags.push("LA decision not yet recorded and its date has passed");
    rows.push({
      pupilId: pupil.id,
      pupilName: displayName(pupil),
      yearGroup: pupil.yearGroup,
      schoolId: pupil.tenantId,
      dueBy,
      packId: open?.id ?? null,
      meetingDate: open?.meetingDate ?? null,
      stage,
      reportDue: stage === "HELD" ? after?.reportDue ?? null : null,
      decisionDue: stage === "HELD" || stage === "REPORTED" ? after?.decisionDue ?? null : null,
      decision: open?.laDecision ?? null,
      flags,
    });
  }
  return rows.sort((a, b) => (a.dueBy?.getTime() ?? Infinity) - (b.dueBy?.getTime() ?? Infinity));
}

/** The meeting record as stored JSON. */
export const asJson = (r: MeetingRecord) => r as unknown as Prisma.InputJsonValue;
