/** T4: attainment, progress and attendance (APP-10). Pure checks shared by the API and screens. */
export type SubjectRow = { subject: string; points: { date: string; value: string }[]; standardisedScore?: string | null };

export function cleanSubjects(input: unknown): { subjects: SubjectRow[]; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(input)) return { subjects: [], errors: input === undefined ? [] : ["Subjects must be a list"] };
  const subjects: SubjectRow[] = [];
  for (const raw of input.slice(0, 20)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const subject = typeof r.subject === "string" ? r.subject.trim().slice(0, 80) : "";
    if (!subject) continue;
    const points = (Array.isArray(r.points) ? r.points : [])
      .slice(0, 12)
      .map((p) => ({ date: String((p as Record<string, unknown>)?.date ?? "").slice(0, 10), value: String((p as Record<string, unknown>)?.value ?? "").trim().slice(0, 40) }))
      .filter((p) => p.value && /^\d{4}-\d{2}-\d{2}$/.test(p.date));
    const ss = typeof r.standardisedScore === "string" || typeof r.standardisedScore === "number" ? String(r.standardisedScore).slice(0, 20) : null;
    subjects.push({ subject, points: points.sort((a, b) => a.date.localeCompare(b.date)), standardisedScore: ss });
  }
  return { subjects, errors };
}

/** At least three data points per subject show the rate of progress (APP-10). Advice only. */
export function attainmentGaps(subjects: SubjectRow[]) {
  if (!subjects.length) return ["No subjects recorded yet"];
  return subjects.filter((s) => s.points.length < 3).map((s) => `${s.subject} has ${s.points.length} of 3 data points`);
}
