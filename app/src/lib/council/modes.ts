/**
 * X5: how each local authority works with eSEND. Pure, so screens can import it.
 *   NATIVE (Option A)        the LA uses eSEND's own council screens
 *   INTEGRATED (Option B)    the LA works in its own case system; events arrive through a connector (X2 to X7)
 *   OFF_PLATFORM (Option C)  the LA does not use eSEND; schools and families send request packs and record
 *                            what the LA did
 * Default is NATIVE, which is how eSEND behaved before the setting existed.
 */
export const COUNCIL_MODES = ["NATIVE", "INTEGRATED", "OFF_PLATFORM"] as const;
export type CouncilMode = (typeof COUNCIL_MODES)[number];
export const COUNCIL_MODE_SETTING = "COUNCIL_MODE";
export const DEFAULT_COUNCIL_MODE: CouncilMode = "NATIVE";

export const COUNCIL_MODE_LABELS: Record<CouncilMode, string> = {
  NATIVE: "A: uses eSEND's council screens",
  INTEGRATED: "B: works in its own system, linked to eSEND",
  OFF_PLATFORM: "C: not on eSEND (request packs and recorded outcomes)",
};

export const COUNCIL_EVENT_KINDS = [
  "REQUEST_RECEIVED",
  "REFERRAL_RECEIVED",
  "ACKNOWLEDGED",
  "CONSIDERING",
  "ASSESSMENT_DECISION",
  "ISSUE_DECISION",
  "ADVICE_REQUESTED",
  "PLAN_ISSUED",
  "PLAN_AMENDED",
  "AMENDMENT_PROPOSED",
  "AMENDMENT_NOT_MADE",
  "REVIEW_DECISION",
  "DECISION_LETTER",
  "CEASE",
  "TRANSFER",
  "TRIBUNAL_ORDER",
] as const;
export type CouncilEventKind = (typeof COUNCIL_EVENT_KINDS)[number];

export const COUNCIL_EVENT_LABELS: Record<CouncilEventKind, string> = {
  REQUEST_RECEIVED: "Request for assessment received",
  REFERRAL_RECEIVED: "Child brought to the council's attention",
  ACKNOWLEDGED: "Request acknowledged",
  CONSIDERING: "Council considering",
  ISSUE_DECISION: "Decision whether to issue a plan",
  ASSESSMENT_DECISION: "Decision whether to assess",
  ADVICE_REQUESTED: "Advice requested",
  PLAN_ISSUED: "Plan issued",
  PLAN_AMENDED: "Plan amended",
  AMENDMENT_PROPOSED: "Proposed amendments sent to the family",
  AMENDMENT_NOT_MADE: "Notice that the plan will not be amended",
  REVIEW_DECISION: "Decision after annual review",
  DECISION_LETTER: "Decision letter",
  CEASE: "Plan ceased",
  TRANSFER: "Plan transferred",
  TRIBUNAL_ORDER: "Tribunal order",
};

export function isCouncilMode(v: unknown): v is CouncilMode {
  return typeof v === "string" && (COUNCIL_MODES as readonly string[]).includes(v);
}

/** Native council screens (decide, amend in eSEND) are shown only for a NATIVE LA. */
export function laScreensEnabled(mode: CouncilMode) {
  return mode === "NATIVE";
}
