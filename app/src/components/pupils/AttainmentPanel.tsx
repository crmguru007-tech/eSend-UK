"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui/primitives";

type Point = { date: string; value: string };
type Subject = { subject: string; points: Point[]; standardisedScore?: string | null };
type Summary = {
  subjectsJson: Subject[] | null;
  attendancePercent: number | null;
  attendancePeriod: string | null;
  unauthorisedAbsences: number | null;
  suspensions: number | null;
  exclusions: number | null;
  partTimeTimetable: boolean;
  partTimeNote: string | null;
  behaviourNote: string | null;
  physicalInterventions?: string | null;
  updatedAt: string;
};
const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

/** T4: attainment, progress and attendance (APP-10). Physical interventions are for the safeguarding lead only. */
export function AttainmentPanel({ pupilId }: { pupilId: string }) {
  const [s, setS] = useState<Summary | null>(null);
  const [gaps, setGaps] = useState<string[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/attainment`);
    if (!r.ok) return;
    const j = await r.json();
    setS(j.summary);
    setGaps(j.gaps ?? []);
    setCanEdit(j.canEdit);
    setRestricted(Boolean(j.seesRestricted));
    setLoaded(true);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!loaded || (!s && !canEdit)) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Attainment, progress and attendance</h2>
      {editing ? (
        <AttainmentForm pupilId={pupilId} s={s} restricted={restricted} onDone={() => { setEditing(false); void load(); }} />
      ) : (
        <Card className="space-y-2 p-4 text-sm">
          {!s && <p>Nothing recorded yet. Councils usually expect this with a request.</p>}
          {s?.subjectsJson?.map((x) => (
            <p key={x.subject}>
              <strong>{x.subject}</strong>: {x.points.map((p) => `${p.value} (${p.date})`).join(", ") || "no data yet"}
              {x.standardisedScore ? `. Standardised score ${x.standardisedScore}` : ""}
            </p>
          ))}
          {s && (
            <p>
              Attendance: {s.attendancePercent ?? "not recorded"}
              {s.attendancePercent !== null ? "%" : ""}
              {s.attendancePeriod ? ` (${s.attendancePeriod})` : ""}. Unauthorised absences {s.unauthorisedAbsences ?? 0}, suspensions {s.suspensions ?? 0}, exclusions {s.exclusions ?? 0}.
              {s.partTimeTimetable ? ` On a part-time timetable${s.partTimeNote ? `: ${s.partTimeNote}` : ""}.` : ""}
            </p>
          )}
          {s?.behaviourNote && <p>Behaviour: {s.behaviourNote}</p>}
          {restricted && s?.physicalInterventions && <p>Physical interventions (restricted): {s.physicalInterventions}</p>}
          {gaps.length > 0 && <p className="text-[var(--ink-muted)]">To show progress over time: {gaps.join("; ")}.</p>}
          {canEdit && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              {s ? "Update" : "Add"}
            </Button>
          )}
        </Card>
      )}
    </section>
  );
}

function AttainmentForm({ pupilId, s, restricted, onDone }: { pupilId: string; s: Summary | null; restricted: boolean; onDone: () => void }) {
  const [subjects, setSubjects] = useState<Subject[]>(s?.subjectsJson?.length ? s.subjectsJson : [{ subject: "Reading", points: [] }, { subject: "Writing", points: [] }, { subject: "Maths", points: [] }]);
  const [f, setF] = useState({
    attendancePercent: s?.attendancePercent?.toString() ?? "",
    attendancePeriod: s?.attendancePeriod ?? "",
    unauthorisedAbsences: s?.unauthorisedAbsences?.toString() ?? "",
    suspensions: s?.suspensions?.toString() ?? "",
    exclusions: s?.exclusions?.toString() ?? "",
    partTimeTimetable: s?.partTimeTimetable ?? false,
    partTimeNote: s?.partTimeNote ?? "",
    behaviourNote: s?.behaviourNote ?? "",
    physicalInterventions: s?.physicalInterventions ?? "",
  });
  const [msg, setMsg] = useState<string | null>(null);
  const setPoint = (i: number, j: number, k: keyof Point, v: string) => setSubjects(subjects.map((x, a) => (a === i ? { ...x, points: x.points.map((p, b) => (b === j ? { ...p, [k]: v } : p)) } : x)));
  async function save() {
    const { physicalInterventions, ...rest } = f;
    const body = { subjects, ...rest, ...(restricted ? { physicalInterventions } : {}) };
    const r = await fetch(`/api/pupils/${pupilId}/attainment`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) onDone();
    else setMsg(`Could not save (${j.error ?? r.status}).`);
  }
  const box = (k: keyof typeof f, label: string, type = "text") => (
    <label className="block">
      {label}
      <input type={type} className={field} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <Card className="space-y-3 p-4 text-sm">
      {msg && <p role="status">{msg}</p>}
      <fieldset className="space-y-2">
        <legend className="font-medium">Attainment over time (at least three points per subject shows progress)</legend>
        {subjects.map((x, i) => (
          <div key={i} className="space-y-1 rounded-md border border-[var(--line)] p-2">
            <div className="grid grid-cols-2 gap-2">
              <input className={field} aria-label="Subject" value={x.subject} onChange={(e) => setSubjects(subjects.map((y, a) => (a === i ? { ...y, subject: e.target.value } : y)))} />
              <input className={field} aria-label="Standardised score" placeholder="Standardised score (optional)" value={x.standardisedScore ?? ""} onChange={(e) => setSubjects(subjects.map((y, a) => (a === i ? { ...y, standardisedScore: e.target.value } : y)))} />
            </div>
            {x.points.map((p, j) => (
              <div key={j} className="grid grid-cols-2 gap-2">
                <input type="date" className={field} aria-label="Date" value={p.date} onChange={(e) => setPoint(i, j, "date", e.target.value)} />
                <input className={field} aria-label="Result" placeholder="Result (e.g. working towards, 85)" value={p.value} onChange={(e) => setPoint(i, j, "value", e.target.value)} />
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setSubjects(subjects.map((y, a) => (a === i ? { ...y, points: [...y.points, { date: "", value: "" }] } : y)))}>
              Add a data point
            </Button>
          </div>
        ))}
        <Button size="sm" variant="ghost" onClick={() => setSubjects([...subjects, { subject: "", points: [] }])}>
          Add a subject
        </Button>
      </fieldset>
      <div className="grid grid-cols-2 gap-2">
        {box("attendancePercent", "Attendance %", "number")}
        {box("attendancePeriod", "Period (e.g. this school year)")}
        {box("unauthorisedAbsences", "Unauthorised absences", "number")}
        {box("suspensions", "Suspensions", "number")}
        {box("exclusions", "Exclusions", "number")}
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={f.partTimeTimetable} onChange={(e) => setF({ ...f, partTimeTimetable: e.target.checked })} /> On a part-time timetable
      </label>
      {f.partTimeTimetable && box("partTimeNote", "Details and review date")}
      <label className="block">
        Behaviour summary
        <textarea className={field} rows={2} value={f.behaviourNote} onChange={(e) => setF({ ...f, behaviourNote: e.target.value })} />
      </label>
      {restricted && (
        <label className="block">
          Physical interventions (restricted to the safeguarding lead)
          <textarea className={field} rows={2} value={f.physicalInterventions} onChange={(e) => setF({ ...f, physicalInterventions: e.target.value })} />
        </label>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  );
}
