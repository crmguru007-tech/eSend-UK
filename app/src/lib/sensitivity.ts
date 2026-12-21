import type { Role } from "@prisma/client";

/**
 * Q1 to Q3: sensitivity classes. Every observation, report, concern and file carries one, and the server
 * applies it on every read and export, on top of the existing audience and approval rules.
 *
 *   S0     child-friendly       anyone who can see the pupil, including the child
 *   S1     standard             anyone who can see the pupil (the existing rules decide the rest)
 *   S2     health               health professionals, the family, school leaders, the LA
 *   S2_MH  mental health        health professionals and the family in full; school leaders a summary
 *                               only, unless the family consented to more (Q2)
 *   S3     social care          social workers, the family, school leaders, the LA
 *   S4     restricted safeguarding   the school's designated safeguarding leads only
 *   S5     restricted location  safeguarding leads, the SENCo and the headteacher
 *
 * People outside a class see that a record exists, marked restricted, without its content (Q3). The
 * exception is S4: nobody outside it learns that a safeguarding record exists.
 * The author of a record always sees it. Defaults follow brief 9.3; an author can narrow the class
 * of what they write but never widen it.
 */
export const SENSITIVITY_CLASSES = ["S0", "S1", "S2", "S2_MH", "S3", "S4", "S5"] as const;
export type Sensitivity = (typeof SENSITIVITY_CLASSES)[number];

export const SENSITIVITY_LABELS: Record<Sensitivity, string> = {
  S0: "Child-friendly",
  S1: "Standard",
  S2: "Health",
  S2_MH: "Mental health",
  S3: "Social care",
  S4: "Restricted: safeguarding",
  S5: "Restricted: location",
};

/** How restrictive a class is, for "narrow but never widen". Same-rank classes are not interchangeable. */
const RANK: Record<Sensitivity, number> = { S0: 0, S1: 1, S2: 2, S3: 2, S2_MH: 3, S5: 3, S4: 4 };

export function isSensitivity(v: unknown): v is Sensitivity {
  return typeof v === "string" && (SENSITIVITY_CLASSES as readonly string[]).includes(v);
}

/** The default class for something written by this role (brief 9.3). */
export function defaultSensitivity(authorRole: Role, kind: "observation" | "report" | "concern" | "voice" | "media" = "observation", concernType?: string): Sensitivity {
  if (kind === "concern" && concernType === "SAFEGUARDING_ROUTE") return "S4";
  if (kind === "voice") return "S0";
  if (authorRole === "HEALTH_PROFESSIONAL") return "S2";
  if (authorRole === "SOCIAL_WORKER") return "S3";
  return "S1";
}

/**
 * The class to store: the requested one if it narrows (or keeps) the default, otherwise an error.
 * Safeguarding concerns are always S4 whatever is asked.
 */
export function chooseSensitivity(requested: unknown, fallback: Sensitivity): Sensitivity {
  if (fallback === "S4") return "S4";
  if (requested === undefined || requested === null || requested === "") return fallback;
  if (!isSensitivity(requested)) throw Object.assign(new Error("INVALID_SENSITIVITY"), { code: "INVALID_SENSITIVITY" });
  if (requested === fallback) return requested;
  if (RANK[requested] <= RANK[fallback]) throw Object.assign(new Error("CANNOT_WIDEN_SENSITIVITY"), { code: "CANNOT_WIDEN_SENSITIVITY" });
  return requested;
}

export type Viewer = {
  id: string;
  role: Role;
  organisationId: string | null;
  /** Receives the school's safeguarding concerns: a named designated safeguarding lead or the headteacher (R1). */
  isDsl?: boolean;
  /** A social care provider's Registered Care Manager (360 feedback, video 10). */
  isCareManager?: boolean;
};
export type ClassContext = {
  /** The pupil's home school. */
  pupilTenantId: string;
  authorId?: string | null;
  /** Q2: the family agreed that mental health detail may be shared with the school. */
  mhDetailConsent?: boolean;
};

/** full: read it; summary: the summary only (Q2); masked: knows it exists, not what it says (Q3); none: never knows. */
export type ClassAccess = "full" | "summary" | "masked" | "none";

const FAMILY: Role[] = ["PARENT", "PUPIL"];
const LEADERS: Role[] = ["SENCO", "HEADTEACHER", "DPO"];
const LA: Role[] = ["LA_USER", "LA_ADMIN"];

export function classAccess(v: Viewer, cls: string | null | undefined, ctx: ClassContext): ClassAccess {
  const c: Sensitivity = isSensitivity(cls) ? cls : "S1";
  if (ctx.authorId && ctx.authorId === v.id) return "full";
  const home = Boolean(v.organisationId) && v.organisationId === ctx.pupilTenantId;
  const leader = home && LEADERS.includes(v.role);
  const dsl = home && v.isDsl === true;
  switch (c) {
    case "S0":
    case "S1":
      return "full";
    case "S2":
      return v.role === "HEALTH_PROFESSIONAL" || FAMILY.includes(v.role) || leader || LA.includes(v.role) ? "full" : "masked";
    case "S2_MH":
      if (v.role === "HEALTH_PROFESSIONAL" || FAMILY.includes(v.role)) return "full";
      if (leader) return ctx.mhDetailConsent ? "full" : "summary";
      return "masked";
    case "S3":
      return v.role === "SOCIAL_WORKER" || FAMILY.includes(v.role) || leader || LA.includes(v.role) ? "full" : "masked";
    case "S4":
      return dsl ? "full" : "none";
    case "S5":
      return dsl || (home && (v.role === "SENCO" || v.role === "HEADTEACHER")) ? "full" : "masked";
  }
}

/** What a masked record shows instead of its content (Q3). */
export function maskedText(cls: string | null | undefined) {
  const c: Sensitivity = isSensitivity(cls) ? cls : "S1";
  return `Restricted (${SENSITIVITY_LABELS[c].toLowerCase()}). You do not have access to what it says.`;
}

/** Consent purpose for Q2: the family allows mental health detail to be shared with the school. */
export const MH_DETAIL_CONSENT = "MENTAL_HEALTH_DETAIL_TO_SCHOOL";
