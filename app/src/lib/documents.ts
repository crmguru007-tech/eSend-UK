/**
 * T21: document types for evidence, with the readiness item each one satisfies (T11). Pure, for screens too.
 */
export const DOC_TYPES: Record<string, { label: string; readiness?: string }> = {
  EP_REPORT: { label: "Educational psychology report", readiness: "ep" },
  SALT_REPORT: { label: "Speech and language therapy report", readiness: "salt" },
  OT_REPORT: { label: "Occupational therapy or physiotherapy report", readiness: "ot" },
  PAEDIATRIC: { label: "Paediatric or diagnosis letter", readiness: "paediatric" },
  CAMHS: { label: "CAMHS or mental health report", readiness: "camhs" },
  SPECIALIST_TEACHER: { label: "Specialist teacher or sensory service report" },
  PRIVATE_REPORT: { label: "Private report commissioned by the family" },
  PROVISION_MAP: { label: "Costed provision map", readiness: "provisionMap" },
  ATTAINMENT: { label: "Attainment, progress and attendance", readiness: "attainment" },
  BEHAVIOUR: { label: "Behaviour log or risk assessment", readiness: "behaviour" },
  HEALTHCARE_PLAN: { label: "Individual healthcare plan", readiness: "healthcarePlan" },
  EARLY_HELP: { label: "Early Help assessment or plan", readiness: "earlyHelp" },
  EARLY_YEARS: { label: "Two-year check, EYFS profile or Portage", readiness: "earlyYears" },
  POST16: { label: "Study programme or careers record", readiness: "post16" },
  CHRONOLOGY: { label: "Chronology", readiness: "chronology" },
  HOME_EVIDENCE: { label: "Home evidence (diary, log)", readiness: "homeEvidence" },
  PREVIOUS_PLAN: { label: "Previous plan or support plan" },
  GRADUATED: { label: "Graduated approach evidence (assess, plan, do, review)" },
  AUTHORITY: { label: "Evidence of authority (court order, LPA, deputyship)", readiness: "authority" },
  CONSENT_FORM: { label: "Signed consent form" },
  LA_LETTER: { label: "Letter from the local authority" },
  OTHER: { label: "Other" },
};

export const NEED_AREAS = ["COMMUNICATION", "COGNITION", "SEMH", "SENSORY_PHYSICAL", "HEALTH", "SOCIAL_CARE", "PREPARING_FOR_ADULTHOOD"] as const;
export const NEED_LABELS: Record<(typeof NEED_AREAS)[number], string> = {
  COMMUNICATION: "Communication and interaction",
  COGNITION: "Cognition and learning",
  SEMH: "Social, emotional and mental health",
  SENSORY_PHYSICAL: "Sensory and physical",
  HEALTH: "Health",
  SOCIAL_CARE: "Social care",
  PREPARING_FOR_ADULTHOOD: "Preparing for adulthood",
};

export const isDocType = (v: unknown): v is string => typeof v === "string" && v in DOC_TYPES;

/** T21: reports older than 12 months may be out of date (still included; the requester says if a new one is awaited). */
export function possiblyOutOfDate(reportDate: Date | null | undefined, now = new Date()) {
  if (!reportDate) return false;
  const limit = new Date(now);
  limit.setFullYear(limit.getFullYear() - 1);
  return reportDate < limit;
}

/** T21: may this viewer see a third-party document yet? The LA reviews it first; the uploader always sees theirs. */
export function thirdPartyVisible(a: { thirdParty?: boolean | null; thirdPartyReviewedAt?: Date | null; uploadedById: string }, viewer: { id: string; role: string }) {
  if (!a.thirdParty || a.thirdPartyReviewedAt) return true;
  return a.uploadedById === viewer.id || viewer.role === "LA_USER" || viewer.role === "LA_ADMIN";
}

/**
 * 360 feedback (video 11): evidence can be attached to every part of a graduated approach cycle. A reference is
 * "cycleId" (the cycle as a whole) or "cycleId:part" where part is needs, assessments, outcomes, review, or
 * provision.N for row N of the support given.
 */
export const GRADUATED_PART = /^(needs|assessments|outcomes|review|provision\.\d{1,3})$/;
export function parseGraduatedRef(v: unknown): { cycleId: string; part: string | null } | null {
  if (typeof v !== "string" || !v) return null;
  const [cycleId, part, ...rest] = v.split(":");
  if (rest.length || !/^[a-z0-9]{8,40}$/i.test(cycleId)) return null;
  if (part !== undefined && !GRADUATED_PART.test(part)) return null;
  return { cycleId, part: part ?? null };
}
