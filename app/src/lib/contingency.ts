import { prisma } from "./db";
import { CONFIDENTIAL_FOOTER } from "./review-export";
import { DUE_RULES } from "./due-rules";

/**
 * W7 (part): an offline list of every open statutory step in the council's area with its due date, so
 * statutory work can carry on during an outage. Names, date of birth, school and the step only: no
 * narrative, no plan content, no safeguarding.
 */
export type ContingencyRow = { child: string; dateOfBirth: string; school: string; step: string; dueBy: string; rule: string };

const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : "");

export async function contingencyRows(laId: string, now = new Date()): Promise<ContingencyRow[]> {
  const schools = await prisma.organisation.findMany({ where: { laId } });
  const ids = schools.map((s) => s.id);
  const pupils = await prisma.pupil.findMany({ where: { tenantId: { in: ids }, status: "ACTIVE" } });
  const pupil = (id: string) => pupils.find((p) => p.id === id);
  const school = (id: string) => schools.find((s) => s.id === id)?.name ?? "";
  const rows: ContingencyRow[] = [];
  const add = (pupilId: string, step: string, due: Date | null | undefined, rule: string) => {
    const p = pupil(pupilId);
    if (!p || !due) return;
    rows.push({ child: p.legalName, dateOfBirth: d(p.dateOfBirth), school: school(p.tenantId), step, dueBy: d(due), rule: DUE_RULES[rule]?.source ?? "" });
  };
  const requests = await prisma.assessmentRequest.findMany({ where: { tenantId: { in: ids } } });
  for (const r of requests) if (["SUBMITTED", "CONSIDERING", "INFO_NEEDED"].includes(r.status)) add(r.pupilId, "Decision whether to assess", r.decisionDueBy, "ASSESSMENT_DECISION");
  const advice = await prisma.adviceRequest.findMany({ where: { tenantId: { in: ids }, status: { in: ["REQUESTED", "CHANGES_REQUESTED"] } } });
  for (const a of advice) add(a.pupilId, `Advice (${a.adviceType.toLowerCase().replace(/_/g, " ")})`, a.dueBy, "ADVICE");
  const packs = await prisma.reviewPack.findMany({ where: { tenantId: { in: ids } } });
  for (const p of packs) {
    if (p.meetingDate && p.meetingDate > now) add(p.pupilId, "Annual review meeting", p.meetingDate, "ANNUAL_REVIEW");
    if (p.laDecisionBy && !p.decisionLetterDate && p.heldAt) add(p.pupilId, "Council decision after review", p.laDecisionBy, "REVIEW_DECISION");
  }
  const amends = await prisma.planAmendmentDraft.findMany({ where: { tenantId: { in: ids }, status: "SERVED" } });
  for (const a of amends) {
    if (a.responseDueBy && a.responseDueBy > now) add(a.pupilId, "Family comments on proposed amendments", a.responseDueBy, "AMEND_RESPONSE");
    add(a.pupilId, "Amended plan or notice", a.finalDueBy, "AMEND_ISSUE");
  }
  return rows.sort((a, b) => a.dueBy.localeCompare(b.dueBy));
}

export function contingencyCsv(rows: ContingencyRow[]) {
  const cell = (v: string) => {
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["child", "date_of_birth", "school", "step", "due_by", "legal_source"];
  return [head.join(","), ...rows.map((r) => [r.child, r.dateOfBirth, r.school, r.step, r.dueBy, r.rule].map(cell).join(",")), "", cell(CONFIDENTIAL_FOOTER)].join("\r\n");
}
