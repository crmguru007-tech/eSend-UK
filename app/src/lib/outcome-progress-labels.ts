/** N10 and N13 labels, pure for screens and exports. PfA areas: SEND Code of Practice 2015, chapter 8. */
export const PFA_TAGS = ["EMPLOYMENT", "INDEPENDENT_LIVING", "COMMUNITY", "HEALTH"] as const;
export const PFA_LABELS: Record<(typeof PFA_TAGS)[number], string> = {
  EMPLOYMENT: "Employment and higher education",
  INDEPENDENT_LIVING: "Independent living",
  COMMUNITY: "Friends, relationships and community",
  HEALTH: "Good health",
};
export const STEP_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "ACHIEVED", "DROPPED"] as const;

/** Year 9 and above (or 13+ with no year group recorded). */
export function pfaDue(yearGroup: string | null | undefined, age: number) {
  const y = Number(String(yearGroup ?? "").match(/\d+/)?.[0] ?? NaN);
  return Number.isFinite(y) ? y >= 9 : age >= 13;
}

