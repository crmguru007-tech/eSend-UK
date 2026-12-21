import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * School settings with their allowed ranges. Review and concern timescales are placeholders until the
 * stakeholder confirms them (Q11, Q13); the school can change them here meanwhile.
 */
export const SETTINGS = {
  reportMaxWords: { label: "Longest report (words)", min: 200, max: 20000, default: 5000, group: "Reports" },
  adhocFreeSenco: { label: "Extra reports a SENCo can write per pupil per day without a reason", min: 0, max: 50, default: 10, group: "Reports" },
  adhocCeilingSenco: { label: "Most extra reports a SENCo can write per pupil per day", min: 1, max: 100, default: 20, group: "Reports" },
  adhocFreeSocialWorker: { label: "Extra reports a social worker can write per pupil per day without a reason", min: 0, max: 50, default: 5, group: "Reports" },
  adhocCeilingSocialWorker: { label: "Most extra reports a social worker can write per pupil per day", min: 1, max: 100, default: 10, group: "Reports" },
  concernAckDays: { label: "Days to acknowledge a concern", min: 1, max: 30, default: 2, group: "Concerns" },
  concernRespondDays: { label: "Days to respond to a concern", min: 1, max: 90, default: 10, group: "Concerns" },
  reviewCirculateWeeksBefore: { label: "Weeks before the review meeting to circulate the pack", min: 0, max: 8, default: 2, group: "Annual reviews" },
  reviewSchoolReportWeeksAfter: { label: "Weeks after the meeting for the school's report to the LA", min: 0, max: 8, default: 2, group: "Annual reviews" },
  reviewLaDecisionWeeksAfter: { label: "Weeks after the meeting for the LA decision", min: 0, max: 12, default: 4, group: "Annual reviews" },
  reviewAdviserNoticeWeeks: { label: "Weeks before the review meeting to tell health and other advisers", min: 2, max: 12, default: 6, group: "Annual reviews" },
  reviewMonthsUnder5: { label: "Months between reviews for a child under 5", min: 3, max: 12, default: 6, group: "Annual reviews" },
  // T3: hourly costs for the costed provision map (placeholders; each school sets its own, including on-costs).
  rateTa: { label: "Teaching assistant, cost per hour (£)", min: 0, max: 500, default: 18, group: "Provision costs" },
  rateTeacher: { label: "Teacher, cost per hour (£)", min: 0, max: 500, default: 45, group: "Provision costs" },
  rateSenco: { label: "SENCo, cost per hour (£)", min: 0, max: 500, default: 50, group: "Provision costs" },
  rateSpecialist: { label: "Specialist staff, cost per hour (£)", min: 0, max: 500, default: 60, group: "Provision costs" },
  notionalThreshold: { label: "Notional SEN threshold per pupil (£)", min: 0, max: 100000, default: 6000, group: "Provision costs" },
  // 360 feedback (video 2): each school decides who may load a child's EHC plan into eSEND. The SENCo always
  // may. 1 = allowed, 0 = not allowed.
  planLoadSchoolAdmin: { label: "School administrators may load plans (1 yes, 0 no)", min: 0, max: 1, default: 1, group: "Loading plans" },
  planLoadHeadteacher: { label: "The headteacher may load plans (1 yes, 0 no)", min: 0, max: 1, default: 1, group: "Loading plans" },
  planLoadCouncil: { label: "The council may send plans straight into the school's record (1 yes, 0 no)", min: 0, max: 1, default: 1, group: "Loading plans" },
  // 360 feedback (video 11): a school's request goes to the council only once the parent agrees. The law
  // lets a school request without agreement, so a school may turn this off (0).
  requestNeedsParentAgreement: { label: "A school request is sent to the council only once the parent agrees (1 yes, 0 no)", min: 0, max: 1, default: 1, group: "Requests for assessment" },
} as const;
export type SettingKey = keyof typeof SETTINGS;
export type Settings = Record<SettingKey, number>;

export const DEFAULTS = Object.fromEntries(Object.entries(SETTINGS).map(([k, v]) => [k, v.default])) as Settings;

export async function getSettings(tenantId: string | null | undefined): Promise<Settings> {
  if (!tenantId) return { ...DEFAULTS };
  const row = await prisma.schoolSetting.findUnique({ where: { tenantId } });
  const saved = (row?.json ?? {}) as Partial<Settings>;
  return { ...DEFAULTS, ...saved };
}

/** Validate a partial update; unknown keys and out-of-range values are errors, not silently dropped. */
export function validateSettings(input: unknown): { values: Partial<Settings>; errors: string[] } {
  const values: Partial<Settings> = {};
  const errors: string[] = [];
  if (!input || typeof input !== "object") return { values, errors: ["Nothing to save"] };
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const spec = SETTINGS[k as SettingKey];
    if (!spec) {
      errors.push(`Unknown setting ${k}`);
      continue;
    }
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isInteger(n) || n < spec.min || n > spec.max) errors.push(`${spec.label} must be a whole number from ${spec.min} to ${spec.max}`);
    else values[k as SettingKey] = n;
  }
  const merged = { ...DEFAULTS, ...values };
  if (merged.adhocFreeSenco > merged.adhocCeilingSenco) errors.push("A SENCo's reports without a reason cannot exceed their maximum");
  if (merged.adhocFreeSocialWorker > merged.adhocCeilingSocialWorker) errors.push("A social worker's reports without a reason cannot exceed their maximum");
  if (merged.concernAckDays > merged.concernRespondDays) errors.push("Acknowledging a concern cannot take longer than responding to it");
  errors.push(...legalErrors(values));
  return { values, errors };
}

/**
 * S3: timescales (concern and annual review groups) change only through a signed-off proposal. The law sets
 * limits that no setting may cross, whoever signs it off (SEND Regulations 2014 regulation 20; Children and
 * Families Act 2014 s44).
 */
export const TIMESCALE_GROUPS = ["Concerns", "Annual reviews"];
export const isTimescale = (k: string) => TIMESCALE_GROUPS.includes(SETTINGS[k as SettingKey]?.group ?? "");
export const LEGAL_LIMITS: Partial<Record<SettingKey, { min?: number; max?: number; source: string }>> = {
  reviewCirculateWeeksBefore: { min: 2, source: "advice must go round at least 2 weeks before the meeting (SEND Regulations 2014, reg 20(4))" },
  reviewSchoolReportWeeksAfter: { max: 2, source: "the review report must be sent within 2 weeks of the meeting (reg 20(7))" },
  reviewLaDecisionWeeksAfter: { max: 4, source: "the council must decide within 4 weeks of the meeting (reg 20(10))" },
  reviewAdviserNoticeWeeks: { min: 2, source: "invitations go at least 2 weeks before the meeting (reg 20(1))" },
  reviewMonthsUnder5: { max: 12, source: "plans are reviewed at least every 12 months (Children and Families Act 2014, s44(1))" },
};

export function legalErrors(values: Partial<Settings>) {
  const out: string[] = [];
  for (const [k, v] of Object.entries(values)) {
    const lim = LEGAL_LIMITS[k as SettingKey];
    if (!lim || typeof v !== "number") continue;
    if ((lim.min !== undefined && v < lim.min) || (lim.max !== undefined && v > lim.max)) out.push(`${SETTINGS[k as SettingKey].label}: not allowed, because ${lim.source}`);
  }
  return out;
}

export async function saveSettings(tenantId: string, values: Partial<Settings>, actorId: string) {
  const current = await getSettings(tenantId);
  const json = { ...current, ...values } as unknown as Prisma.InputJsonValue;
  await prisma.schoolSetting.upsert({ where: { tenantId }, create: { tenantId, json, updatedById: actorId }, update: { json, updatedById: actorId } });
  return { before: current, after: json };
}
