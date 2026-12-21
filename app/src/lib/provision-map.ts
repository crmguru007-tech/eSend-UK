/**
 * T3: the costed provision map (APP-09), worked out from the graduated approach record. Pure, so screens can
 * use it. Cost per pupil = hours x hourly rate / group size, plus any bought-in cost for the pupil.
 * Finance figures are for the school and the LA only.
 */
export const MAP_ROLES = ["TA", "TEACHER", "SENCO", "SPECIALIST", "EXTERNAL"] as const;
export type MapRole = (typeof MAP_ROLES)[number];
export const MAP_ROLE_LABELS: Record<MapRole, string> = { TA: "Teaching assistant", TEACHER: "Teacher", SENCO: "SENCo", SPECIALIST: "Specialist staff", EXTERNAL: "Bought-in service" };

export type Rates = { rateTa: number; rateTeacher: number; rateSenco: number; rateSpecialist: number; notionalThreshold: number };
export type MapInputRow = { what?: string; who?: string; role?: string; sessionsPerWeek?: string; minutes?: string; weeks?: string; groupSize?: string; externalCost?: string; impact?: string };
export type MapRow = { cycle: number; what: string; role: MapRole | null; sessionsPerWeek: number; minutes: number; weeks: number; groupSize: number; hours: number; hourlyRate: number; costPerPupil: number; impact: string; complete: boolean };

const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const rateFor = (role: MapRole | null, r: Rates) => (role === "TA" ? r.rateTa : role === "TEACHER" ? r.rateTeacher : role === "SENCO" ? r.rateSenco : role === "SPECIALIST" ? r.rateSpecialist : 0);

export function costRow(cycle: number, row: MapInputRow, rates: Rates): MapRow {
  const role = (MAP_ROLES as readonly string[]).includes(String(row.role)) ? (row.role as MapRole) : null;
  const sessionsPerWeek = num(row.sessionsPerWeek);
  const minutes = num(row.minutes);
  const weeks = num(row.weeks);
  const groupSize = Math.max(1, Math.round(num(row.groupSize)) || 1);
  const hours = Math.round(((sessionsPerWeek * minutes * weeks) / 60) * 100) / 100;
  const hourlyRate = rateFor(role, rates);
  const costPerPupil = Math.round(((hours * hourlyRate) / groupSize + num(row.externalCost)) * 100) / 100;
  const complete = Boolean(role) && (role === "EXTERNAL" ? num(row.externalCost) > 0 : sessionsPerWeek > 0 && minutes > 0 && weeks > 0);
  return { cycle, what: row.what ?? "", role, sessionsPerWeek, minutes, weeks, groupSize, hours, hourlyRate, costPerPupil, impact: row.impact ?? "", complete };
}

export function provisionMap(cycles: { cycleNumber: number; provisionJson: unknown }[], rates: Rates) {
  const rows = cycles.flatMap((c) => ((c.provisionJson as MapInputRow[] | null) ?? []).map((r) => costRow(c.cycleNumber, r, rates)));
  const total = Math.round(rows.reduce((s, r) => s + r.costPerPupil, 0) * 100) / 100;
  const hours = Math.round(rows.reduce((s, r) => s + r.hours, 0) * 100) / 100;
  return { rows, totalHours: hours, totalCost: total, threshold: rates.notionalThreshold, overThreshold: total > rates.notionalThreshold, costed: rows.some((r) => r.complete) };
}
