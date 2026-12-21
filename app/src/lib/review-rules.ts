import { isAfter } from "date-fns";

/**
 * Rules for annual review meetings and decisions (O6, O8), kept free of database code so screens can use them.
 */
export const RECOMMENDATIONS = ["MAINTAIN", "AMEND", "CEASE"] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];
export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  MAINTAIN: "Maintain the plan as it is",
  AMEND: "Amend the plan",
  CEASE: "Cease the plan",
};
export const OUTCOME_PROGRESS = { CONTINUE: "Continue", CHANGE: "Change", ACHIEVED: "Achieved" } as const;
export const PROVISION_EFFECTIVE = { YES: "Effective", PARTLY: "Partly effective", NO: "Not effective" } as const;
export const PLAN_SECTIONS = ["A", "B", "C", "D", "E", "F", "G", "H1", "H2", "I", "J", "K"] as const;

/**
 * Rights information for the decision letter (O8). Provisional wording until it is signed off (Q13):
 * maintain and cease carry appeal rights (reg 20(11)); after "amend" the rights come with the amended plan.
 */
export const DECISION_RIGHTS: Record<Recommendation, string> = {
  MAINTAIN:
    "The local authority has decided to keep the plan as it is. You can appeal this decision to the SEND Tribunal. Before appealing you must contact a mediation adviser, unless the appeal is only about the school or other institution named. Information and advice services (SENDIASS) can help, free of charge.",
  AMEND:
    "The local authority has decided to amend the plan. It will send you the proposed changes and you will have at least 15 days to comment and ask for a particular school or other institution to be named. Your appeal rights come with the final amended plan.",
  CEASE:
    "The local authority has decided to stop maintaining the plan. You can appeal this decision to the SEND Tribunal, and the plan stays in place while an appeal is under way. Before appealing you must contact a mediation adviser. Information and advice services (SENDIASS) can help, free of charge.",
};

export type MeetingRecord = {
  heldAt: string;
  attendees: string[];
  invitedAbsent: string[];
  childParticipation: string;
  childViews: string;
  parentViews: string;
  outcomes: { ref: string; wording: string; progress: keyof typeof OUTCOME_PROGRESS; note: string }[];
  provision: { ref: string; wording: string; effective: keyof typeof PROVISION_EFFECTIVE; note: string }[];
  pfaDiscussion: string | null;
  recommendation: Recommendation;
  amendments: { section: string; proposed: string; reason: string; evidence: string }[];
  ceaseReasons: string | null;
  recordedById: string;
  recordedAt: string;
};

/** "Year 9", "Y10", "9" give 9, 10, 9. Reception is 0 and nursery -1. Null when not recorded. */
export function yearNumber(yearGroup: string | null | undefined): number | null {
  if (!yearGroup) return null;
  const t = yearGroup.trim().toLowerCase();
  if (/^(r|rec|reception)\b/.test(t)) return 0;
  if (/nursery/.test(t)) return -1;
  const m = t.match(/(\d{1,2})/);
  return m ? Number(m[1]) : null;
}

/** Preparing-for-adulthood discussion is required from Year 9 (REV-11). */
export const needsPfa = (yearGroup: string | null | undefined) => (yearNumber(yearGroup) ?? 0) >= 9;

export class ReviewRuleError extends Error {
  constructor(public code: string, public details: string[] = []) {
    super(code);
  }
}

const text = (v: unknown, max = 5000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v: unknown, max = 50) =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [])
    .map((x) => text(x, 200))
    .filter(Boolean)
    .slice(0, max);

/**
 * Check and tidy a meeting record (O6). Throws ReviewRuleError("INVALID_MEETING_RECORD", reasons) listing
 * everything missing, so the form can show it all at once.
 */
export function validateMeetingRecord(
  input: Record<string, unknown>,
  ctx: { yearGroup: string | null; outcomes: { ref: string; wording: string }[]; provision: { ref: string; wording: string }[]; recordedById: string; now?: Date }
): MeetingRecord {
  const errors: string[] = [];
  const now = ctx.now ?? new Date();
  const held = typeof input.heldAt === "string" && input.heldAt ? new Date(input.heldAt) : null;
  if (!held || Number.isNaN(held.getTime())) errors.push("Give the date the meeting was held");
  else if (isAfter(held, now)) errors.push("The meeting date cannot be in the future");
  const attendees = list(input.attendees);
  if (!attendees.length) errors.push("List who attended");
  const childParticipation = text(input.childParticipation, 2000);
  if (!childParticipation) errors.push("Say how the child or young person took part");
  const rec = String(input.recommendation ?? "") as Recommendation;
  if (!RECOMMENDATIONS.includes(rec)) errors.push("Choose a recommendation: maintain, amend or cease");

  const byRef = <T extends { ref: unknown }>(rows: unknown) => new Map(((Array.isArray(rows) ? rows : []) as T[]).map((r) => [String(r.ref), r]));
  const outIn = byRef<{ ref: unknown; progress?: unknown; note?: unknown }>(input.outcomes);
  const outcomes = ctx.outcomes.map((o) => {
    const r = outIn.get(o.ref);
    const progress = String(r?.progress ?? "") as keyof typeof OUTCOME_PROGRESS;
    if (!(progress in OUTCOME_PROGRESS)) errors.push(`Record progress for outcome ${o.ref}`);
    return { ref: o.ref, wording: o.wording, progress, note: text(r?.note, 2000) };
  });
  const provIn = byRef<{ ref: unknown; effective?: unknown; note?: unknown }>(input.provision);
  const provision = ctx.provision.map((p) => {
    const r = provIn.get(p.ref);
    const effective = String(r?.effective ?? "") as keyof typeof PROVISION_EFFECTIVE;
    if (!(effective in PROVISION_EFFECTIVE)) errors.push(`Say whether provision ${p.ref} was effective`);
    return { ref: p.ref, wording: p.wording, effective, note: text(r?.note, 2000) };
  });

  const pfaDiscussion = text(input.pfaDiscussion, 5000) || null;
  if (needsPfa(ctx.yearGroup) && !pfaDiscussion) errors.push("From Year 9 the record must cover preparing for adulthood");

  const amendments = (Array.isArray(input.amendments) ? input.amendments : [])
    .map((a: Record<string, unknown>) => ({ section: String(a?.section ?? "").toUpperCase(), proposed: text(a?.proposed), reason: text(a?.reason, 2000), evidence: text(a?.evidence, 2000) }))
    .filter((a) => a.section || a.proposed || a.reason);
  if (rec === "AMEND") {
    if (!amendments.length) errors.push("An amend recommendation needs at least one proposed change");
    for (const a of amendments) {
      if (!(PLAN_SECTIONS as readonly string[]).includes(a.section)) errors.push(`"${a.section || "?"}" is not a plan section (A to K)`);
      if (!a.proposed || !a.reason) errors.push(`Each proposed change to section ${a.section || "?"} needs the change and the reason`);
    }
  }
  const ceaseReasons = text(input.ceaseReasons, 5000) || null;
  if (rec === "CEASE" && !ceaseReasons) errors.push("A cease recommendation needs the reasons");

  if (errors.length) throw new ReviewRuleError("INVALID_MEETING_RECORD", errors);
  return {
    heldAt: held!.toISOString(),
    attendees,
    invitedAbsent: list(input.invitedAbsent),
    childParticipation,
    childViews: text(input.childViews),
    parentViews: text(input.parentViews),
    outcomes,
    provision,
    pfaDiscussion,
    recommendation: rec,
    amendments: rec === "AMEND" ? amendments : [],
    ceaseReasons: rec === "CEASE" ? ceaseReasons : null,
    recordedById: ctx.recordedById,
    recordedAt: now.toISOString(),
  };
}

