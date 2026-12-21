import type { Role } from "@prisma/client";

export const LA_AMEND_ROLES: Role[] = ["LA_USER", "LA_ADMIN"];

export function canAmendPlan(role: Role) {
  return LA_AMEND_ROLES.includes(role);
}

/**
 * Roles that can ever load a plan. 360 feedback (video 2): plans can come in several ways (the SENCo, a school
 * administrator, the headteacher, or the council sending it straight in), and each school chooses which of
 * these it uses in its settings (see planLoaderAllowed in authz.ts).
 */
export function canImportPlan(role: Role) {
  return (
    canAmendPlan(role) ||
    role === "SENCO" ||
    role === "SCHOOL_ADMIN" ||
    role === "HEADTEACHER"
  );
}

export function canApprove(role: Role) {
  return role === "SENCO" || role === "HEADTEACHER";
}

/** Who can add / bulk-import pupils into a school tenant. */
export function canManagePupils(role: Role) {
  return role === "SENCO" || role === "SCHOOL_ADMIN" || role === "HEADTEACHER";
}

export function isParentPool(role: Role) {
  return role === "PARENT" || role === "PUPIL";
}

export function schoolAdminRestrictedSections() {
  return ["C", "D", "J", "K"] as const;
}

export function schoolAdminSeesNarratives() {
  return false;
}

/** INV-1: non-LA must never mutate Layer 1 plan content. */
export function assertCanMutatePlan(role: Role) {
  if (!canAmendPlan(role)) {
    const err = new Error("PLAN_AMEND_FORBIDDEN");
    (err as Error & { code: string }).code = "PLAN_AMEND_FORBIDDEN";
    throw err;
  }
}
