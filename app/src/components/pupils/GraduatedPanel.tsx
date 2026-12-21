"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { MAP_ROLES, MAP_ROLE_LABELS } from "@/lib/provision-map";

type Row = Record<string, string>;
type Cycle = {
  id: string;
  cycleNumber: number;
  startDate: string;
  reviewDate: string | null;
  status: string;
  needsSummary: string | null;
  assessmentsJson: Row[] | null;
  outcomes: string | null;
  provisionJson: Row[] | null;
  entryData: string | null;
  exitData: string | null;
  childView: string | null;
  parentView: string | null;
  reviewNotes: string | null;
  nextStep: string | null;
  contributionsJson: { name: string; role: string; at: string; text: string }[] | null;
};
const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "open");
const NEXT: Record<string, string> = { CONTINUE: "Carry on", ADJUST: "Change the support", REQUEST_ASSESSMENT: "Ask for an EHC needs assessment", STEP_DOWN: "Less support needed" };
const PROV_COLS = [
  ["what", "Support"],
  ["who", "Who"],
  ["frequency", "How often"],
  ["groupSize", "Group size"],
  ["weeks", "Weeks"],
] as const;
// T3: the figures that cost the provision map. Role sets the hourly rate from the school's settings.
const COST_COLS = [
  ["sessionsPerWeek", "Sessions a week"],
  ["minutes", "Minutes each"],
  ["externalCost", "Bought-in cost £"],
  ["impact", "Impact"],
] as const;
type MapSummary = { rows: { cycle: number; what: string; hours: number; costPerPupil: number; complete: boolean }[]; totalHours: number; totalCost: number; threshold: number; overThreshold: boolean; costed: boolean };
const gbp = (n: number) => n.toLocaleString("en-GB", { style: "currency", currency: "GBP" });

/** T2: assess, plan, do, review cycles (APP-08). */
export function GraduatedPanel({ pupilId }: { pupilId: string }) {
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [canWrite, setCanWrite] = useState(false);
  const [canContribute, setCanContribute] = useState(false);
  const [editing, setEditing] = useState<Partial<Cycle> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [map, setMap] = useState<MapSummary | null>(null);
  const [files, setFiles] = useState<GradFile[]>([]);
  const load = useCallback(async () => {
    const f = await fetch(`/api/attachments?pupilId=${pupilId}&kind=EVIDENCE`);
    setFiles(f.ok ? ((await f.json()).attachments as GradFile[]).filter((a) => a.graduatedRef) : []);
    const r = await fetch(`/api/graduated?pupilId=${pupilId}`);
    if (!r.ok) return;
    const j = await r.json();
    setCycles(j.cycles);
    setCanWrite(j.canWrite);
    setCanContribute(j.canContribute);
    const m = await fetch(`/api/graduated/map?pupilId=${pupilId}`);
    setMap(m.ok ? await m.json() : null);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function send(body: Record<string, unknown>, ok: string) {
    const r = await fetch("/api/graduated", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : j.error === "REVIEW_INCOMPLETE" ? "To mark it reviewed, add the review date, what the review found and the next step." : `Could not save (${j.error ?? r.status}).`);
    void load();
    return r.ok;
  }
  if (!cycles.length && !canWrite) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Graduated approach (assess, plan, do, review)</h2>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {cycles.map((c) => (
        <Card key={c.id} className="space-y-2 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>
              Cycle {c.cycleNumber}: {day(c.startDate)} to {day(c.reviewDate)}
            </strong>
            <span className="flex items-center gap-2">
              <Badge tone={c.status === "REVIEWED" ? "ok" : "neutral"}>{c.status === "REVIEWED" ? "Reviewed" : "In progress"}</Badge>
              {canWrite && (
                <Button size="sm" variant="secondary" onClick={() => setEditing(c)}>
                  Edit
                </Button>
              )}
            </span>
          </div>
          {c.needsSummary && <p>Needs: {c.needsSummary}</p>}
          <Evidence pupilId={pupilId} refKey={`${c.id}:needs`} label="needs and assessments" files={files} canAdd={canWrite || canContribute} onDone={load} />
          {c.outcomes && <p>Outcomes sought: {c.outcomes}</p>}
          <Evidence pupilId={pupilId} refKey={`${c.id}:outcomes`} label="outcomes" files={files} canAdd={canWrite || canContribute} onDone={load} />
          {c.provisionJson && c.provisionJson.length > 0 && (
            <table className="w-full text-xs">
              <thead>
                <tr>
                  {PROV_COLS.map(([, l]) => <th key={l} scope="col" className="text-left">{l}</th>)}
                  <th scope="col" className="text-left">Evidence</th>
                </tr>
              </thead>
              <tbody>
                {c.provisionJson.map((p, i) => (
                  <tr key={i}>
                    {PROV_COLS.map(([k]) => <td key={k}>{p[k]}</td>)}
                    <td>
                      <Evidence pupilId={pupilId} refKey={`${c.id}:provision.${i}`} label={p.what || "this support"} files={files} canAdd={canWrite || canContribute} onDone={load} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(c.entryData || c.exitData) && <p>Entry data: {c.entryData ?? "none"}. Exit data: {c.exitData ?? "none"}.</p>}
          {c.childView && <p>Child&apos;s view: {c.childView}</p>}
          {c.parentView && <p>Parent&apos;s view: {c.parentView}</p>}
          {c.reviewNotes && <p>Review: {c.reviewNotes}{c.nextStep ? ` Next step: ${NEXT[c.nextStep]}.` : ""}</p>}
          <Evidence pupilId={pupilId} refKey={`${c.id}:review`} label="the review (entry and exit data, views)" files={files} canAdd={canWrite || canContribute} onDone={load} />
          {c.contributionsJson?.map((x, i) => (
            <p key={i} className="text-[var(--ink-muted)]">
              {x.name} ({x.role.toLowerCase()}), {day(x.at)}: {x.text}
            </p>
          ))}
          {(canContribute || canWrite) && <Contribute onSend={(text) => send({ action: "contribute", id: c.id, text }, "Added.")} />}
        </Card>
      ))}
      {map && map.rows.length > 0 && (
        <Card className="space-y-1 p-4 text-sm">
          <strong>Costed provision map (school and council only)</strong>
          {map.costed ? (
            <p>
              {map.totalHours} hours of support costing {gbp(map.totalCost)} for this child across {new Set(map.rows.map((r) => r.cycle)).size} cycle(s).{" "}
              {map.overThreshold ? `This is above the notional SEN budget threshold of ${gbp(map.threshold)}.` : `The notional SEN budget threshold is ${gbp(map.threshold)}.`}
            </p>
          ) : (
            <p className="text-[var(--ink-muted)]">Add who delivers it, sessions a week, minutes and weeks to each support row to cost the map.</p>
          )}
          {map.rows.some((r) => !r.complete) && <p className="text-[var(--ink-muted)]">{map.rows.filter((r) => !r.complete).length} row(s) cannot be costed yet.</p>}
        </Card>
      )}
      {canWrite && !editing && (
        <Button size="sm" variant="secondary" onClick={() => setEditing({ provisionJson: [{}] as Row[] })}>
          Start a new cycle
        </Button>
      )}
      {editing && <CycleForm pupilId={pupilId} c={editing} onDone={() => setEditing(null)} send={send} />}
    </section>
  );
}

type GradFile = { id: string; filename: string; createdAt: string; graduatedRef: string | null; possiblyOutOfDate?: boolean };

/** 360 feedback (video 11): files that evidence one part of a cycle, and a way to add one. */
function Evidence({ pupilId, refKey, label, files, canAdd, onDone, compact }: { pupilId: string; refKey: string; label: string; files: GradFile[]; canAdd: boolean; onDone: () => void; compact?: boolean }) {
  const mine = files.filter((f) => f.graduatedRef === refKey);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function upload(file: File) {
    setBusy(true);
    setErr(null);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("kind", "EVIDENCE");
    fd.set("pupilId", pupilId);
    fd.set("docType", "GRADUATED");
    fd.set("graduatedRef", refKey);
    const r = await fetch("/api/attachments", { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) setErr(`Could not upload (${j.error ?? r.status}).`);
    onDone();
  }
  if (!mine.length && !canAdd) return null;
  return (
    <div className={compact ? "space-y-1 text-xs" : "space-y-1 text-xs text-[var(--ink-muted)]"}>
      {!compact && <span>Evidence for {label}: </span>}
      {mine.map((f) => (
        <a key={f.id} className="mr-2 underline" href={`/api/attachments/${f.id}`} target="_blank" rel="noopener">
          {f.filename}
        </a>
      ))}
      {!mine.length && !compact && <span>none yet. </span>}
      {canAdd && (
        <label className="cursor-pointer underline">
          {busy ? "Uploading…" : "Attach evidence"}
          <input type="file" className="sr-only" aria-label={`Attach evidence for ${label}`} disabled={busy} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
        </label>
      )}
      {err && <span role="alert"> {err}</span>}
    </div>
  );
}

function Contribute({ onSend }: { onSend: (t: string) => Promise<boolean> }) {
  const [t, setT] = useState("");
  return (
    <div className="flex gap-2">
      <input className={field} placeholder="Add what you have seen" value={t} onChange={(e) => setT(e.target.value)} />
      <Button size="sm" variant="secondary" disabled={!t.trim()} onClick={() => void onSend(t).then((ok) => ok && setT(""))}>
        Add
      </Button>
    </div>
  );
}

function CycleForm({ pupilId, c, onDone, send }: { pupilId: string; c: Partial<Cycle>; onDone: () => void; send: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [f, setF] = useState({
    startDate: c.startDate?.slice(0, 10) ?? "",
    reviewDate: c.reviewDate?.slice(0, 10) ?? "",
    needsSummary: c.needsSummary ?? "",
    outcomes: c.outcomes ?? "",
    entryData: c.entryData ?? "",
    exitData: c.exitData ?? "",
    childView: c.childView ?? "",
    parentView: c.parentView ?? "",
    reviewNotes: c.reviewNotes ?? "",
    nextStep: c.nextStep ?? "",
  });
  const [prov, setProv] = useState<Row[]>(c.provisionJson?.length ? c.provisionJson : [{}]);
  const text = (k: keyof typeof f, label: string) => (
    <label className="block">
      {label}
      <textarea className={field} rows={2} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  async function save(reviewed: boolean) {
    const ok = await send({ action: "save", pupilId, id: c.id, ...f, nextStep: f.nextStep || null, provision: prov, reviewed }, reviewed ? "Cycle saved and marked reviewed." : "Cycle saved.");
    if (ok) onDone();
  }
  return (
    <Card className="space-y-2 p-4 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label>
          Start
          <input type="date" className={field} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
        </label>
        <label>
          Review
          <input type="date" className={field} value={f.reviewDate} onChange={(e) => setF({ ...f, reviewDate: e.target.value })} />
        </label>
      </div>
      {text("needsSummary", "Assess: what are the needs? (include assessments and scores)")}
      {text("outcomes", "Plan: outcomes sought")}
      <fieldset className="space-y-1">
        <legend>Do: the support</legend>
        {prov.map((p, i) => (
          <div key={i} className="space-y-1 rounded-md border border-[var(--line)] p-1">
            <div className="grid grid-cols-5 gap-1">
              {PROV_COLS.map(([k, l]) => (
                <input key={k} className={field} placeholder={l} aria-label={l} value={p[k] ?? ""} onChange={(e) => setProv(prov.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
              ))}
            </div>
            <div className="grid grid-cols-5 gap-1">
              <select className={field} aria-label="Delivered by" value={p.role ?? ""} onChange={(e) => setProv(prov.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))}>
                <option value="">Delivered by…</option>
                {MAP_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {MAP_ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              {COST_COLS.map(([k, l]) => (
                <input key={k} className={field} placeholder={l} aria-label={l} value={p[k] ?? ""} onChange={(e) => setProv(prov.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
              ))}
            </div>
          </div>
        ))}
        <Button size="sm" variant="ghost" onClick={() => setProv([...prov, {}])}>Add a row</Button>
      </fieldset>
      {text("entryData", "Entry data")}
      {text("exitData", "Exit data")}
      {text("childView", "Child's view")}
      {text("parentView", "Parent's view")}
      {text("reviewNotes", "Review: what difference did it make?")}
      <select className={field} value={f.nextStep} onChange={(e) => setF({ ...f, nextStep: e.target.value })} aria-label="Next step">
        <option value="">Next step…</option>
        {Object.entries(NEXT).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void save(false)}>Save</Button>
        <Button size="sm" variant="secondary" onClick={() => void save(true)}>Save and mark reviewed</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  );
}
