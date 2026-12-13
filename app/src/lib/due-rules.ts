/**
 * S5 and part of S3: every due date eSEND shows, with the rule and where it comes from. Pure (no database),
 * so screens can show "Why this date?" beside a date. `version` and `effectiveFrom` mark the rule set;
 * a change to a timescale means a new entry, never an edit. A school's own timescale settings change only
 * through a proposal signed off by a council admin (S3, api/settings/changes).
 * Family response windows are minimums in law and eSEND never shortens them.
 */
export type DueRule = { key: string; label: string; rule: string; source: string; url: string; effectiveFrom: string; version: number; familyMinimum?: boolean };

const SEND_REGS = "https://www.legislation.gov.uk/uksi/2014/1530";
const CFA = "https://www.legislation.gov.uk/ukpga/2014/6";

export const DUE_RULES: Record<string, DueRule> = {
  ASSESSMENT_DECISION: { key: "ASSESSMENT_DECISION", label: "Decision whether to assess", rule: "The council decides whether to carry out an EHC needs assessment within 6 weeks of receiving the request.", source: "SEND Regulations 2014, regulation 5(1)", url: `${SEND_REGS}/regulation/5`, effectiveFrom: "2014-09-01", version: 1 },
  ADVICE: { key: "ADVICE", label: "Advice for an assessment", rule: "Advisers give their advice within 6 weeks of the council's request.", source: "SEND Regulations 2014, regulation 8(1)", url: `${SEND_REGS}/regulation/8`, effectiveFrom: "2014-09-01", version: 1 },
  NOT_TO_ISSUE: { key: "NOT_TO_ISSUE", label: "Decision not to issue a plan", rule: "If the council decides not to issue a plan, it tells the family within 16 weeks of the request.", source: "SEND Regulations 2014, regulation 10(1)", url: `${SEND_REGS}/regulation/10`, effectiveFrom: "2014-09-01", version: 1 },
  DRAFT_RESPONSE: { key: "DRAFT_RESPONSE", label: "Comments on a draft plan", rule: "The family has at least 15 days to comment on a draft plan and ask for a school or other setting to be named.", source: "SEND Regulations 2014, regulation 13(1)", url: `${SEND_REGS}/regulation/13`, effectiveFrom: "2014-09-01", version: 1, familyMinimum: true },
  FINAL_PLAN: { key: "FINAL_PLAN", label: "Final plan", rule: "The final plan is issued within 20 weeks of the request for assessment.", source: "SEND Regulations 2014, regulation 13(2)", url: `${SEND_REGS}/regulation/13`, effectiveFrom: "2014-09-01", version: 1 },
  ANNUAL_REVIEW: { key: "ANNUAL_REVIEW", label: "Annual review", rule: "The plan is reviewed at least every 12 months (every 3 to 6 months for a child under 5, as good practice).", source: "Children and Families Act 2014, section 44(1); SEND Regulations 2014, regulation 2; SEND Code of Practice 9.178", url: `${CFA}/section/44`, effectiveFrom: "2014-09-01", version: 1 },
  REVIEW_INVITES: { key: "REVIEW_INVITES", label: "Review invitations", rule: "Everyone required is invited at least 2 weeks before the meeting.", source: "SEND Regulations 2014, regulation 20(1) and (2)", url: `${SEND_REGS}/regulation/20`, effectiveFrom: "2014-09-01", version: 1, familyMinimum: true },
  REVIEW_CIRCULATE: { key: "REVIEW_CIRCULATE", label: "Advice sent round before a review", rule: "Advice and information are sent to everyone invited at least 2 weeks before the meeting.", source: "SEND Regulations 2014, regulation 20(4)", url: `${SEND_REGS}/regulation/20`, effectiveFrom: "2014-09-01", version: 1, familyMinimum: true },
  REVIEW_REPORT: { key: "REVIEW_REPORT", label: "Review report", rule: "The school sends the review report to the council and everyone invited within 2 weeks of the meeting.", source: "SEND Regulations 2014, regulation 20(7)", url: `${SEND_REGS}/regulation/20`, effectiveFrom: "2014-09-01", version: 1 },
  REVIEW_DECISION: { key: "REVIEW_DECISION", label: "Council decision after a review", rule: "The council decides whether to keep, amend or cease the plan and tells the family within 4 weeks of the meeting.", source: "SEND Regulations 2014, regulation 20(10)", url: `${SEND_REGS}/regulation/20`, effectiveFrom: "2014-09-01", version: 1 },
  AMEND_RESPONSE: { key: "AMEND_RESPONSE", label: "Comments on proposed amendments", rule: "The family has at least 15 days to comment on proposed amendments.", source: "SEND Regulations 2014, regulation 22(2)", url: `${SEND_REGS}/regulation/22`, effectiveFrom: "2014-09-01", version: 1, familyMinimum: true },
  AMEND_ISSUE: { key: "AMEND_ISSUE", label: "Amended plan issued", rule: "The amended plan, or notice that it will not be amended, is sent within 8 weeks of the proposed amendments.", source: "SEND Regulations 2014, regulation 22(3)", url: `${SEND_REGS}/regulation/22`, effectiveFrom: "2014-09-01", version: 1 },
  PHASE_TRANSFER: { key: "PHASE_TRANSFER", label: "Phase transfer", rule: "When a child moves between phases, the plan is reviewed and amended by 15 February (31 March for a move from secondary school to post-16).", source: "SEND Regulations 2014, regulation 18", url: `${SEND_REGS}/regulation/18`, effectiveFrom: "2014-09-01", version: 1 },
  APPEAL: { key: "APPEAL", label: "Appeal to the SEND Tribunal", rule: "An appeal is usually made within 2 months of the decision letter, or 1 month from a mediation certificate if that is later. The letter itself gives the deadline.", source: "Tribunal Procedure (First-tier Tribunal) (HESC) Rules 2008, rule 20", url: "https://www.legislation.gov.uk/uksi/2008/2699/rule/20", effectiveFrom: "2014-09-01", version: 1, familyMinimum: true },
  SAR: { key: "SAR", label: "Subject access request", rule: "Answered within one month of receipt, extendable by two further months for complex requests.", source: "UK GDPR Article 12(3)", url: "https://www.legislation.gov.uk/eur/2016/679/article/12", effectiveFrom: "2018-05-25", version: 1 },
  COMPLAINT: { key: "COMPLAINT", label: "Data protection complaint", rule: "A complaint to the controller is acknowledged within 30 days and answered without undue delay.", source: "Data Protection Act 2018 section 164A, inserted by the Data (Use and Access) Act 2025 section 103", url: "https://www.legislation.gov.uk/ukpga/2025/18/section/103", effectiveFrom: "2026-06-19", version: 1 },
};

export const dueRule = (key: string): DueRule | null => DUE_RULES[key] ?? null;
