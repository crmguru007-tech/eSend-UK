import { isBankHoliday, ymd } from "./bank-holidays";
/**
 * Epic T: rules for the request-for-assessment journey, kept free of database code so screens can use them.
 * Wording is plain English and a placeholder until it is checked with families and an LA (INIT-10).
 */

/** T1: case statuses from brief 7.2. */
export const CASE_STATUSES = [
  "READINESS_DRAFT",
  "REFERRAL",
  "SUBMITTED",
  "SUBMITTED_EXTERNAL",
  "INFO_NEEDED",
  "CONSIDERING",
  "NOT_ASSESSING",
  "ASSESSING",
  "DECISION_TO_ISSUE",
  "NOT_ISSUING",
  "DRAFT_PLAN",
  "CONSULTATION",
  "FINAL_ISSUED",
  "APPEAL_FLAG",
  "PAUSED",
  "WITHDRAWN",
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** T17: what each status means for a family, who is doing what. */
export const CASE_STAGE: Record<CaseStatus, { stage: string; plain: string; who: string }> = {
  READINESS_DRAFT: { stage: "Getting ready", plain: "The request is being prepared. Nothing has been sent to the council yet.", who: "You and the school" },
  REFERRAL: { stage: "Brought to the council's attention", plain: "Someone has told the council about the child. This is not a request for assessment.", who: "The council" },
  SUBMITTED: { stage: "Request sent", plain: "The council has the request. It has 6 weeks from the day it received it to decide whether to assess.", who: "The council" },
  SUBMITTED_EXTERNAL: { stage: "Request sent", plain: "The request was sent to the council outside eSEND. The council has 6 weeks from the day it received it to decide whether to assess.", who: "The council" },
  INFO_NEEDED: { stage: "More information asked for", plain: "The council has asked for more information. The 6-week clock keeps running.", who: "You or the school" },
  CONSIDERING: { stage: "Council deciding whether to assess", plain: "The council is deciding whether to carry out an assessment.", who: "The council" },
  NOT_ASSESSING: { stage: "Council decided not to assess", plain: "The council decided not to assess. Its letter explains why and how to challenge the decision.", who: "You decide what to do next" },
  ASSESSING: { stage: "Assessment under way", plain: "Professionals are giving their advice. Each has 6 weeks.", who: "The council and professionals" },
  DECISION_TO_ISSUE: { stage: "Council deciding whether to issue a plan", plain: "The advice is in. The council is deciding whether to issue a plan.", who: "The council" },
  NOT_ISSUING: { stage: "Council decided not to issue a plan", plain: "The council decided not to issue a plan. Its letter explains why and how to challenge the decision.", who: "You decide what to do next" },
  DRAFT_PLAN: { stage: "Draft plan being written", plain: "The council is writing a draft plan.", who: "The council" },
  CONSULTATION: { stage: "Draft plan to comment on", plain: "You have at least 15 days to comment on the draft and name a school.", who: "You" },
  FINAL_ISSUED: { stage: "Plan issued", plain: "The plan has been issued. It is reviewed at least once a year.", who: "The school and the council" },
  APPEAL_FLAG: { stage: "Mediation or appeal", plain: "Mediation or an appeal is under way.", who: "You and the council" },
  PAUSED: { stage: "Paused", plain: "The case is paused for a recorded reason.", who: "The council" },
  WITHDRAWN: { stage: "Withdrawn", plain: "The request was withdrawn. The record is kept.", who: "Nobody" },
};

/**
 * T7: the routes a request can take (brief table 6.1). R6 is a referral, never a request (T10). R8, a new
 * request after a refusal, keeps its underlying route and links to the earlier one (T20). R7, a request the
 * council received on paper, is entered by council staff under its underlying route (intake PAPER), with the
 * 6-week clock running from the date it arrived (recordPaperRequest).
 */
export const REQUEST_ROUTES = ["R1", "R2", "R3", "R4", "R5", "R6", "R9"] as const;
export type RequestRoute = (typeof REQUEST_ROUTES)[number];

export const ROUTE_INFO: Record<RequestRoute, { label: string; who: string; legal: string; you: string }> = {
  R1: { label: "Parent request", who: "A parent or carer", legal: "Statutory request (Children and Families Act 2014, section 36)", you: "your child" },
  R2: { label: "Young person request", who: "A young person over compulsory school age", legal: "Statutory request (section 36)", you: "you" },
  R3: { label: "Representative request", who: "A deputy, attorney or representative for a young person who lacks capacity", legal: "Statutory request on the young person's behalf (section 36)", you: "the young person" },
  R4: { label: "School or college request", who: "The headteacher or SENCo for the school", legal: "Statutory request (section 36)", you: "the pupil" },
  R5: { label: "Early years setting request", who: "The manager or SENCo of a funded early years setting", legal: "Statutory request where the setting acts for the child (to confirm with the LA)", you: "the child" },
  R6: { label: "Bring a child to the council's attention", who: "A health or social care professional, or another professional", legal: "Not a request for assessment: the council decides whether to treat it as one after contacting the family", you: "the child" },
  R9: { label: "Detained young person request", who: "The young person, a parent, or the youth custody service", legal: "Statutory request (sections 70 to 75)", you: "the young person" },
};

export type Section = { id: string; text: string; required?: boolean };

/** T7: what each route asks. Same core questions, worded for who is asking, plus route-specific ones. */
export function routeSections(route: RequestRoute, opts: { reRequest?: boolean } = {}): Section[] {
  const who = ROUTE_INFO[route].you;
  if (route === "R6") {
    return [
      { id: "concern", text: "What are you worried about? What needs might the child have?", required: true },
      { id: "involvement", text: "How do you know the child, and what is your service doing?" },
      { id: "familyTold", text: "Have you told the family you are doing this? If not, why not?", required: true },
    ];
  }
  const core: Section[] = [
    { id: "about", text: route === "R2" ? "Tell the council about yourself: what you are good at and what matters to you." : `Tell the council about ${who}: strengths, interests and what matters to them.` },
    { id: "needs", text: route === "R2" ? "What do you find hard? What are your needs?" : `What does ${who} find hard? What are their needs?`, required: true },
    { id: "tried", text: "What support has been tried so far, for how long, and what difference did it make?" },
    { id: "why", text: "Why do you think an EHC needs assessment is needed now?", required: true },
    { id: "outcomes", text: route === "R2" ? "What do you want to achieve, now and in the future?" : `What would you like ${who} to achieve?` },
  ];
  if (route === "R4" || route === "R5") core.push({ id: "spend", text: "What has the setting already put in place from its own resources (summary of the costed provision)?" });
  if (route === "R5") core.push({ id: "eyfs", text: "Early years: two-year check, EYFS observations, Portage or other early support." });
  if (route === "R9") core.push({ id: "detention", text: "Where is the young person detained, the expected release date, and the home local authority?", required: true });
  if (opts.reRequest) core.unshift({ id: "whatIsNew", text: "The council refused an earlier request. What is new since then (new evidence, new needs, support that did not work)?", required: true });
  return core;
}

/** T5: views given once and reused (APP-06 parent, APP-07 young person). */
export const VIEW_SECTIONS: Record<"PARENT" | "YOUNG_PERSON", Section[]> = {
  PARENT: [
    { id: "about", text: "What is your child like? What are they good at?" },
    { id: "history", text: "Their story so far: early development, health, school." },
    { id: "worries", text: "What worries you most?" },
    { id: "helps", text: "What helps, and what does not?" },
    { id: "hopes", text: "Your hopes for your child, now and in the future." },
  ],
  YOUNG_PERSON: [
    { id: "about", text: "About me: what I am good at and what I enjoy." },
    { id: "hard", text: "What I find hard." },
    { id: "helps", text: "What helps me." },
    { id: "future", text: "What I want for my future: study, work, where I live, friends and health." },
  ],
};

/** T6: consent purposes for the request (APP-04), per purpose and per named service. */
export const REQUEST_CONSENT_PURPOSES: Record<string, string> = {
  ASSESSMENT_REQUEST: "I agree to a request for an EHC needs assessment being made",
  SHARE_LA_SEND_TEAM: "Information may be shared with the council's SEND team for the request",
  SHARE_EDUCATIONAL_PSYCHOLOGY: "Information may be shared with the educational psychology service",
  SHARE_HEALTH: "Information may be shared with health services (for example the paediatrician, therapists)",
  SHARE_SOCIAL_CARE: "Information may be shared with social care",
};

/** T8: the family's view of a school request. Disagreement is flagged, never blocking. */
export const FAMILY_VIEWS = ["AGREES", "DISAGREES", "NOT_ASKED"] as const;

/** T14: how the request was sent. */
export const CHANNELS = ["ESEND", "SECURE_EMAIL", "PORTAL", "POST", "HAND"] as const;
/** R7: routes a paper request can be entered under (R6 referrals are not requests). */
export const PAPER_ROUTES = ["R1", "R2", "R3", "R4", "R5", "R9"] as const;
export const CHANNEL_LABELS: Record<(typeof CHANNELS)[number], string> = {
  ESEND: "Through eSEND",
  SECURE_EMAIL: "Secure email",
  PORTAL: "The council's online portal",
  POST: "Post (tracked)",
  HAND: "By hand",
};

export const isSchoolRoute = (r: string) => r === "R4" || r === "R5";

/** Add working days: Monday to Friday, skipping England and Wales bank holidays and any extra closed days (S4). */
export function addWorkingDays(from: Date, days: number, extraClosed?: Set<string>) {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !isBankHoliday(d) && !extraClosed?.has(ymd(d))) left--;
  }
  return d;
}

/** The council has 6 weeks from receipt to decide whether to assess (Regulation 5). */
export function decisionDue(receivedAt: Date) {
  return new Date(receivedAt.getTime() + 42 * 86_400_000);
}

/** T15: prompts for the requester and the rights-holder. */
export function requestPrompts(r: { status: string; submittedAt: Date | null; acknowledgedAt: Date | null; decisionDueBy: Date | null; laName?: string | null }, caseStatus: string, now = new Date(), sendiass?: string | null) {
  const prompts: { kind: "CHASE" | "WEEK6"; text: string; message?: string }[] = [];
  if (r.status !== "SUBMITTED" || !r.submittedAt) return prompts;
  if (!r.acknowledgedAt && now >= addWorkingDays(r.submittedAt, 5)) {
    prompts.push({
      kind: "CHASE",
      text: "No acknowledgement has been recorded after 5 working days. You can send the council a short message to check it arrived.",
      message: `Dear SEND team,\n\nI sent a request for an EHC needs assessment on ${r.submittedAt.toISOString().slice(0, 10)}. Please confirm you received it and the date you received it.\n\nThank you.`,
    });
  }
  const undecided = ["SUBMITTED", "SUBMITTED_EXTERNAL", "INFO_NEEDED", "CONSIDERING"].includes(caseStatus);
  if (r.decisionDueBy && now >= r.decisionDueBy && undecided) {
    prompts.push({
      kind: "WEEK6",
      text: `The council should have decided by now whether to assess. You can ask the council for its decision. Your local SENDIASS (free, impartial advice about special educational needs) can help: ${sendiass || "search for SENDIASS and your council's name"}.`,
    });
  }
  return prompts;
}

export type ReadinessItem = { key: string; label: string; group: string; owner: string; level: "EXPECTED" | "IF_APPLICABLE"; status: "PRESENT" | "MISSING" | "HELD_ELSEWHERE" | "NOT_APPLICABLE"; auto: boolean; due?: string | null; note?: string | null };

export type ReadinessInput = {
  route: RequestRoute;
  age: number;
  sectionsDone: boolean;
  assessmentConsent: boolean;
  authorityGiven: boolean;
  aboutMe: boolean;
  parentViews: number;
  linkedParents: number;
  youngPersonViews: boolean;
  reviewedCycles: number;
  files: number;
  /** readiness keys satisfied by typed documents (T21), a costed map (T3) or an attainment summary (T4) */
  documents?: string[];
  /** T12: items the target LA says it expects (from the directory); they count as expected */
  expected?: string[];
  manual: Record<string, { status?: string; owner?: string; due?: string; note?: string }>;
};

/** Manual items: things eSEND does not hold yet (T3, T4, typed documents T21). */
const MANUAL: { key: string; label: string; group: string; owner: string; level: "EXPECTED" | "IF_APPLICABLE"; when?: (i: ReadinessInput) => boolean }[] = [
  { key: "provisionMap", label: "Costed provision map (APP-09)", group: "Setting evidence", owner: "School", level: "EXPECTED", when: (i) => i.age >= 5 },
  { key: "attainment", label: "Attainment, progress and attendance (APP-10)", group: "Setting evidence", owner: "School", level: "EXPECTED", when: (i) => i.age >= 5 },
  { key: "behaviour", label: "Behaviour logs or risk assessments", group: "Setting evidence", owner: "School", level: "IF_APPLICABLE" },
  { key: "healthcarePlan", label: "Individual healthcare plan", group: "Setting evidence", owner: "School", level: "IF_APPLICABLE" },
  { key: "earlyHelp", label: "Early Help assessment or plan", group: "Setting evidence", owner: "School", level: "IF_APPLICABLE" },
  { key: "earlyYears", label: "Two-year check, EYFS profile, Portage", group: "Setting evidence", owner: "Setting", level: "EXPECTED", when: (i) => i.age < 5 },
  { key: "post16", label: "Study programme, learning support and careers records", group: "Setting evidence", owner: "College", level: "EXPECTED", when: (i) => i.age >= 16 },
  { key: "ep", label: "Educational psychology report", group: "Professional reports", owner: "Requester", level: "IF_APPLICABLE" },
  { key: "salt", label: "Speech and language therapy report", group: "Professional reports", owner: "Requester", level: "IF_APPLICABLE" },
  { key: "ot", label: "Occupational therapy or physiotherapy report", group: "Professional reports", owner: "Requester", level: "IF_APPLICABLE" },
  { key: "paediatric", label: "Paediatric or diagnosis letters", group: "Professional reports", owner: "Family", level: "IF_APPLICABLE" },
  { key: "camhs", label: "CAMHS or mental health report", group: "Professional reports", owner: "Family", level: "IF_APPLICABLE" },
  { key: "chronology", label: "Chronology of needs and involvement (APP-16)", group: "Other", owner: "Requester", level: "IF_APPLICABLE" },
  { key: "homeEvidence", label: "Home evidence (diaries, logs, videos)", group: "Other", owner: "Family", level: "IF_APPLICABLE" },
];

/**
 * T11: what the LA usually expects, what is present and what is missing (APP-17). Advisory only: it never
 * stops a request being sent (APP-04). Until the LA directory (T12) exists, the list is the national one.
 */
export function readiness(i: ReadinessInput): ReadinessItem[] {
  return readinessBase(i).map((x) => (i.expected?.includes(x.key) ? { ...x, level: "EXPECTED" as const } : x));
}

function readinessBase(i: ReadinessInput): ReadinessItem[] {
  const school = isSchoolRoute(i.route);
  const auto = (key: string, label: string, group: string, owner: string, present: boolean, level: ReadinessItem["level"] = "EXPECTED", note?: string): ReadinessItem => {
    const m = i.manual[key];
    const status = present ? "PRESENT" : m?.status === "HELD_ELSEWHERE" || m?.status === "NOT_APPLICABLE" ? m.status : "MISSING";
    return { key, label, group, owner: m?.owner || owner, level, status, auto: true, due: m?.due ?? null, note: note ?? m?.note ?? null };
  };
  const items: ReadinessItem[] = [
    auto("request", "Request: the needs and why an assessment is needed", "Request and consent", "Requester", i.sectionsDone),
    auto("consent", "Consent to the request and to sharing (APP-04)", "Request and consent", "Family", i.assessmentConsent),
  ];
  if (i.route === "R3") items.push(auto("authority", "Evidence of authority (deputyship, lasting power of attorney)", "Request and consent", "Requester", i.authorityGiven && Boolean(i.documents?.includes("authority")), "EXPECTED", i.authorityGiven && !i.documents?.includes("authority") ? "Authority described; upload a copy of the order or power of attorney" : undefined));
  items.push(auto("childViews", "All About Me: the child's views (APP-05)", "Views", "Family", i.aboutMe));
  items.push(auto("parentViews", "Parent or carer views (APP-06), one per parent if separated", "Views", "Family", i.parentViews > 0, "EXPECTED", i.linkedParents > 1 ? `${i.parentViews} of ${i.linkedParents} parents have given views` : undefined));
  if (i.age >= 16) items.push(auto("ypViews", "Young person's views and aspirations (APP-07)", "Views", "Young person", i.youngPersonViews));
  items.push(auto("apdr", "Graduated approach: at least 2 reviewed assess, plan, do, review cycles (APP-08)", "Setting evidence", school ? "School" : "School (ask them)", i.reviewedCycles >= 2, "EXPECTED", `${i.reviewedCycles} reviewed so far`));
  items.push(auto("files", "Reports and documents uploaded to eSEND", "Professional reports", "Requester", i.files > 0, "IF_APPLICABLE"));
  for (const m of MANUAL) {
    if (m.when && !m.when(i)) continue;
    const saved = i.manual[m.key];
    if (i.documents?.includes(m.key)) {
      items.push({ key: m.key, label: m.label, group: m.group, owner: saved?.owner || m.owner, level: m.level, status: "PRESENT", auto: true, due: saved?.due ?? null, note: saved?.note ?? null });
      continue;
    }
    const status = saved?.status === "PRESENT" || saved?.status === "HELD_ELSEWHERE" || saved?.status === "NOT_APPLICABLE" ? (saved.status as ReadinessItem["status"]) : "MISSING";
    items.push({ key: m.key, label: m.label, group: m.group, owner: saved?.owner || m.owner, level: m.level, status, auto: false, due: saved?.due ?? null, note: saved?.note ?? null });
  }
  return items;
}

/** The "expected" items still missing, for the readiness summary. */
export function missingExpected(items: ReadinessItem[]) {
  return items.filter((x) => x.level === "EXPECTED" && x.status === "MISSING");
}
