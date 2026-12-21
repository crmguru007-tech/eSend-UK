import type { Role } from "@prisma/client";
import { isParentPool } from "./rbac";

/** Kinds of concern (K1, K5, K6) and the plan-change recommendation (J5). */
export const CONCERN_TYPES = ["CONCERN", "DISPUTE", "DISAGREEMENT", "SAFEGUARDING_ROUTE", "PLAN_CHANGE_RECOMMENDATION"] as const;
export type ConcernType = (typeof CONCERN_TYPES)[number];

export const CONCERN_LABELS: Record<ConcernType, string> = {
  CONCERN: "Concern",
  DISAGREEMENT: "Disagreement about provision",
  DISPUTE: "Dispute the accuracy of a record",
  SAFEGUARDING_ROUTE: "Safeguarding (goes to the school's safeguarding lead and headteacher only)",
  PLAN_CHANGE_RECOMMENDATION: "Recommend a change to the plan (to the LA)",
};

/** R1: shown wherever a safeguarding concern can be raised. */
export const EMERGENCY_NOTICE =
  "If a child is in immediate danger, call 999. If you are worried a child is being harmed, contact children's services or your safeguarding lead now; do not wait for this form.";

/** Statuses a concern moves through; ESCALATED also places a legal hold. */
export const CONCERN_STATUSES = ["RAISED", "ACKNOWLEDGED", "RESPONDED", "RESOLVED", "ESCALATED"] as const;

const SENIOR: Role[] = ["SENCO", "HEADTEACHER", "DPO"];
const LA: Role[] = ["LA_USER", "LA_ADMIN"];
/** Professionals who may recommend plan changes; they cannot amend the plan themselves. */
const RECOMMENDERS: Role[] = ["SOCIAL_WORKER", "HEALTH_PROFESSIONAL", "EXTERNAL_PROFESSIONAL", "SENCO", "HEADTEACHER"];

/** Anyone who can see the pupil can raise a safeguarding concern (R1). */
export function mayRaise(role: Role, type: ConcernType): boolean {
  if (type === "PLAN_CHANGE_RECOMMENDATION") return RECOMMENDERS.includes(role);
  if (LA.includes(role)) return type === "SAFEGUARDING_ROUTE" || type === "CONCERN";
  return true;
}

/**
 * Who sees a concern on a pupil they can already read: the person who raised it, senior staff at
 * the pupil's school, and the LA for plan-change recommendations only. Families and other staff
 * never see other people's concerns. Safeguarding concerns are restricted (S4): only the school's
 * designated safeguarding leads and headteacher (`isDsl`) see them, or for a concern raised by a social care
 * provider, that provider's Registered Care Manager (360 feedback, video 10).
 */
export function canSeeConcern(
  user: { id: string; role: Role; organisationId: string | null; isDsl?: boolean; isCareManager?: boolean },
  c: { raisedById: string; type: string; tenantId: string; providerOrgId?: string | null },
  // Kept for callers; since the 360 feedback (video 10) council case officers no longer receive school concerns.
  _ctx: { caseOfficer?: boolean } = {}
): boolean {
  if (c.raisedById === user.id) return true;
  if (c.type === "SAFEGUARDING_ROUTE") {
    // A care provider's concern: its Registered Care Manager. A school's: its DSLs and headteacher only.
    if (c.providerOrgId) return user.isCareManager === true && user.organisationId === c.providerOrgId;
    return user.isDsl === true && user.organisationId === c.tenantId;
  }
  if (isParentPool(user.role)) return false;
  if (LA.includes(user.role)) return c.type === "PLAN_CHANGE_RECOMMENDATION";
  return SENIOR.includes(user.role) && user.organisationId === c.tenantId;
}
