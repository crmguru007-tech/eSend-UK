/**
 * 360 feedback (video 11): a school request reaches the council only once collated and agreed. Tests that are
 * about what happens after sending use this save body to get there: every expected item recorded as held
 * elsewhere, every pre-submission check ticked, and the parent agreeing.
 */
const KEYS = ["request", "consent", "childViews", "parentViews", "ypViews", "apdr", "files", "provisionMap", "attainment", "earlyYears", "post16", "behaviour", "healthcarePlan", "earlyHelp", "ep", "salt", "ot", "paediatric", "camhs", "chronology", "homeEvidence", "authority"];
export const readyToSend = (id: string) => ({
  action: "save",
  id,
  familyInformed: true,
  familyInformedAt: "2026-12-01",
  familyView: "AGREES",
  evidence: Object.fromEntries(KEYS.map((k) => [k, { status: "HELD_ELSEWHERE" }])),
  // The keys of PRE_SUBMIT_CHECKS (lib/request-school.ts); not imported, as that would load prisma before the mock.
  preSubmit: { metParent: true, whyNotOrdinary: true, docsDated: true, adviceFollowed: true },
});
