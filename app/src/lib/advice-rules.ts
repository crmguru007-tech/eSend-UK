/**
 * Epic U: rules for advice and information for an EHC needs assessment (APP-11 to APP-15, APP-21). Pure, so
 * screens can use them. Templates follow the APP documents' headings; per-LA and per-age templates are later.
 */
export const ADVICE_TYPES = ["EDUCATIONAL", "PSYCHOLOGICAL", "HEALTH", "SOCIAL_CARE", "SPECIALIST", "PFA", "QTVI", "QTOD", "MOD", "OTHER"] as const;
export type AdviceType = (typeof ADVICE_TYPES)[number];

export const ADVICE_LABELS: Record<AdviceType, string> = {
  EDUCATIONAL: "Educational advice (APP-11)",
  PSYCHOLOGICAL: "Psychological advice (APP-12)",
  HEALTH: "Health advice (APP-13)",
  SOCIAL_CARE: "Social care advice (APP-14)",
  SPECIALIST: "Specialist advice (APP-15)",
  PFA: "Preparing for adulthood advice",
  QTVI: "Qualified teacher of the visually impaired",
  QTOD: "Qualified teacher of the deaf",
  MOD: "Ministry of Defence education advice",
  OTHER: "Other advice",
};

/** The service type in the provider directory (U8) that usually gives each kind of advice. */
export const SERVICE_FOR: Partial<Record<AdviceType, string>> = {
  EDUCATIONAL: "SCHOOL",
  PSYCHOLOGICAL: "EP",
  HEALTH: "PAEDIATRICS",
  SOCIAL_CARE: "SOCIAL_CARE",
  QTVI: "SENSORY",
  QTOD: "SENSORY",
  PFA: "CAREERS",
};
export const SERVICE_TYPES = ["EP", "SALT", "OT", "PAEDIATRICS", "CAMHS", "SOCIAL_CARE", "SENSORY", "CAREERS", "SCHOOL", "MOD", "OTHER"] as const;

export type AdviceSection = { id: string; text: string; required?: boolean };

const COMMON: AdviceSection[] = [
  { id: "about", text: "About the child: strengths, interests and what works" },
  { id: "needs", text: "Special educational needs (for Section B)", required: true },
  { id: "provision", text: "Recommended provision: who, what, how often (for Section F)", required: true },
  { id: "other", text: "Other information" },
];

export function adviceSections(type: AdviceType): AdviceSection[] {
  switch (type) {
    case "EDUCATIONAL":
      return [COMMON[0], { id: "needs", text: "Special educational needs by area: communication and interaction, cognition and learning, social emotional and mental health, sensory and physical (for Section B)", required: true }, { id: "progress", text: "Attainment and progress, and what the setting has already done" }, COMMON[2], COMMON[3]];
    case "PSYCHOLOGICAL":
      return [COMMON[0], { id: "assessment", text: "Assessments used and what they showed", required: true }, COMMON[1], COMMON[2], COMMON[3]];
    case "HEALTH":
      return [
        { id: "diagnoses", text: "Diagnoses and relevant medical history", required: true },
        { id: "involvement", text: "Current involvement, treatment and medication relevant to education" },
        { id: "impact", text: "How health needs affect learning, participation and daily life", required: true },
        { id: "provision", text: "Recommended provision, and whether it is Section F (educates or trains) or Section G (health)", required: true },
        COMMON[3],
      ];
    case "SOCIAL_CARE":
      return [
        { id: "involvement", text: "Social care involvement and assessments" },
        { id: "needs", text: "Social care needs related to the child's SEN or disability (for Section D)", required: true },
        { id: "provision", text: "Care provision: H1 (Chronically Sick and Disabled Persons Act) and H2 (other)", required: true },
        COMMON[3],
      ];
    case "PFA":
      return [{ id: "aspirations", text: "The young person's aspirations: employment, independent living, friends and community, health", required: true }, COMMON[1], COMMON[2], COMMON[3]];
    default:
      return COMMON;
  }
}

export const OUTCOME_TAGS = ["EDUCATION", "HEALTH", "CARE", "PFA"] as const;

/** U7: the advice the law requires for this child. */
export function requiredAdvice(p: { age: number; yearGroup?: string | null; flags?: { hearing?: boolean; vision?: boolean; armedForces?: boolean } }) {
  const required: AdviceType[] = ["EDUCATIONAL", "PSYCHOLOGICAL", "HEALTH", "SOCIAL_CARE"];
  const year = Number(String(p.yearGroup ?? "").match(/\d+/)?.[0] ?? NaN);
  if ((Number.isFinite(year) && year >= 9) || p.age >= 14) required.push("PFA");
  if (p.flags?.hearing) required.push("QTOD");
  if (p.flags?.vision) required.push("QTVI");
  const offered: AdviceType[] = p.flags?.armedForces ? ["MOD"] : [];
  return { required, offered };
}

/** Advisers have 6 weeks (reg 8). */
export const ADVICE_WEEKS = 6;
export const adviceDue = (from: Date) => new Date(from.getTime() + ADVICE_WEEKS * 7 * 86_400_000);

/** U4: which reminder or escalation is due now and has not been sent. */
export function dueReminder(requestedAt: Date, dueBy: Date, sent: string[], now: Date, addWorkingDays: (d: Date, n: number) => Date) {
  const w = (n: number) => new Date(requestedAt.getTime() + n * 7 * 86_400_000);
  const steps: [string, Date][] = [
    ["W2", w(2)],
    ["W4", w(4)],
    ["W5", w(5)],
    ["ESC5", addWorkingDays(dueBy, 5)],
    ["ESC10", addWorkingDays(dueBy, 10)],
  ];
  // Only the latest step that is due is sent, so a late start does not send a burst of reminders.
  const due = steps.filter(([, at]) => now >= at);
  const latest = due[due.length - 1];
  return latest && !sent.includes(latest[0]) ? latest[0] : null;
}
