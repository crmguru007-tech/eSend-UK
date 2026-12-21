"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { ADVICE_LABELS, ADVICE_TYPES, OUTCOME_TAGS, type AdviceType } from "@/lib/advice-rules";

type Section = { id: string; text: string; required?: boolean };
type Version = { id: string; version: number; sectionsJson: Record<string, string>; outcomesJson: { text: string; tags: string[] }[]; submittedByName: string; createdAt: string };
type Advice = {
  id: string;
  adviceType: AdviceType;
  label: string;
  status: string;
  adviserName: string;
  adviserEmail: string | null;
  dueBy: string;
  holdReason: string | null;
  familyNominated: boolean;
  nominationOutcome: string | null;
  changeRequestNote: string | null;
  sections: Section[];
  versions: Version[];
  mine: boolean;
};
type Data = { advice: Advice[]; coordinator: boolean; flags: Record<string, boolean>; statutory: { required: AdviceType[]; offered: AdviceType[] }; services: { id: string; name: string; serviceType: string }[] };

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const STATUS: Record<string, string> = { REQUESTED: "Asked", SUBMITTED: "Submitted", CHANGES_REQUESTED: "Changes asked for", CANCELLED: "Cancelled", EXISTING_ACCEPTED: "Existing advice used", DECLINED: "Not asked" };
const TAG: Record<string, string> = { EDUCATION: "Education", HEALTH: "Health", CARE: "Care", PFA: "Preparing for adulthood" };

/** Epic U: advice for the EHC needs assessment. Coordinators ask; advisers write; everyone sees what they may. */
export function AdvicePanel({ pupilId }: { pupilId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/advice?pupilId=${pupilId}`);
    if (r.ok) setD(await r.json());
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(body: Record<string, unknown>, ok: string) {
    setMsg(null);
    const r = await fetch("/api/advice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(
      r.ok
        ? typeof ok === "string" && body.action === "statutory"
          ? `${ok}${j.missing?.length ? ` No service is listed for: ${j.missing.map((m: AdviceType) => ADVICE_LABELS[m]).join(", ")}. Ask them by name below.` : ""}`
          : ok
        : j.error === "INCOMPLETE"
          ? `Some needed sections are empty: ${(j.details ?? []).join("; ")}.`
          : j.error === "QUALIFIED_TEACHER_REQUIRED"
            ? "For a child with a hearing or vision impairment, name the qualified specialist teacher you consulted."
            : `Could not do that (${j.error ?? r.status}).`
    );
    void load();
    return r.ok;
  }
  if (!d || (!d.advice.length && !d.coordinator)) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Advice for the needs assessment</h2>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {d.advice.map((a) => (
        <AdviceCard key={a.id} a={a} coordinator={d.coordinator} act={act} />
      ))}
      {d.coordinator && <Coordinate pupilId={pupilId} d={d} act={act} />}
    </section>
  );
}

function AdviceCard({ a, coordinator, act }: { a: Advice; coordinator: boolean; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [note, setNote] = useState("");
  const last = a.versions.at(-1);
  const open = a.status === "REQUESTED" || a.status === "CHANGES_REQUESTED";
  return (
    <Card className="space-y-2 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          {a.label}: {a.adviserName}
        </strong>
        <span className="flex items-center gap-2">
          {a.holdReason && <Badge tone="warn">On hold from sharing</Badge>}
          <Badge tone={a.status === "SUBMITTED" || a.status === "EXISTING_ACCEPTED" ? "ok" : open && new Date(a.dueBy) < new Date() ? "warn" : "neutral"}>{STATUS[a.status] ?? a.status}</Badge>
        </span>
      </div>
      {open && <p className="text-[var(--ink-muted)]">Due by {day(a.dueBy)} (6 weeks from the request).</p>}
      {a.changeRequestNote && open && <p>Changes asked for: {a.changeRequestNote}</p>}
      {a.familyNominated && <p className="text-[var(--ink-muted)]">Named by the family{a.nominationOutcome ? `: ${a.nominationOutcome === "ACCEPTED" ? "asked" : "not asked"}` : ""}.</p>}
      {last && (
        <details>
          <summary className="cursor-pointer underline">
            Version {last.version}, submitted by {last.submittedByName} on {day(last.createdAt)}
          </summary>
          <div className="mt-2 space-y-2">
            {a.sections.map((s) => last.sectionsJson[s.id] && (
              <div key={s.id}>
                <p className="font-medium">{s.text}</p>
                <p className="whitespace-pre-wrap">{last.sectionsJson[s.id]}</p>
              </div>
            ))}
            {last.sectionsJson.qualifiedTeacher && <p>Qualified specialist teacher consulted: {last.sectionsJson.qualifiedTeacher}</p>}
            {last.outcomesJson.length > 0 && (
              <ul className="list-disc pl-5">
                {last.outcomesJson.map((o, i) => (
                  <li key={i}>
                    {o.text}
                    {o.tags.length ? ` (${o.tags.map((t) => TAG[t] ?? t).join(", ")})` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}
      {a.mine && open && <WriteAdvice a={a} act={act} />}
      {coordinator && (
        <div className="flex flex-wrap items-center gap-2">
          {a.status === "SUBMITTED" && (
            <>
              <input className="rounded-md border border-[var(--line)] bg-white px-2 py-1" placeholder="What needs changing" aria-label="What needs changing" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" variant="secondary" disabled={!note.trim()} onClick={() => void act({ action: "changes", id: a.id, note }, "Changes asked for. The adviser will submit a new version.").then((ok) => ok && setNote(""))}>
                Ask for changes
              </Button>
            </>
          )}
          {a.holdReason ? (
            <Button size="sm" variant="ghost" onClick={() => void act({ action: "hold", id: a.id, reason: null }, "Hold lifted. The advice is shared with the family and the other advisers.")}>
              Lift the hold
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => { const reason = window.prompt("Why should this advice not be shared yet?"); if (reason) void act({ action: "hold", id: a.id, reason }, "Hold recorded. Only coordinators and the adviser see it."); }}>
              Hold from sharing
            </Button>
          )}
          {a.familyNominated && !a.nominationOutcome && (
            <Nomination a={a} act={act} />
          )}
        </div>
      )}
    </Card>
  );
}

function Nomination({ a, act }: { a: Advice; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [reason, setReason] = useState("");
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input className="rounded-md border border-[var(--line)] bg-white px-2 py-1" placeholder="Reason" aria-label="Reason for the decision" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" variant="secondary" disabled={!reason.trim()} onClick={() => void act({ action: "nomination", id: a.id, outcome: "ACCEPTED", reason }, "Recorded: the family's adviser is being asked.")}>
        Ask them
      </Button>
      <Button size="sm" variant="ghost" disabled={!reason.trim()} onClick={() => void act({ action: "nomination", id: a.id, outcome: "DECLINED", reason }, "Recorded with the reason.")}>
        Do not ask
      </Button>
    </span>
  );
}

function WriteAdvice({ a, act }: { a: Advice; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const last = a.versions.at(-1);
  const [sections, setSections] = useState<Record<string, string>>(last?.sectionsJson ?? {});
  const [outcomes, setOutcomes] = useState<{ text: string; tags: string[] }[]>(last?.outcomesJson?.length ? last.outcomesJson : [{ text: "", tags: [] }]);
  const [qt, setQt] = useState(last?.sectionsJson.qualifiedTeacher ?? "");
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="space-y-2 rounded-md border border-[var(--line)] p-2">
      <p className="font-medium">Your advice. Once submitted it is locked; changes make a new version.</p>
      {a.sections.map((s) => (
        <label key={s.id} className="block">
          {s.text}
          {s.required ? " (needed)" : ""}
          <textarea className={field} rows={3} value={sections[s.id] ?? ""} onChange={(e) => setSections({ ...sections, [s.id]: e.target.value })} />
        </label>
      ))}
      {a.adviceType === "EDUCATIONAL" && (
        <label className="block">
          Qualified specialist teacher consulted (needed if the child has a hearing or vision impairment)
          <input className={field} value={qt} onChange={(e) => setQt(e.target.value)} />
        </label>
      )}
      <fieldset className="space-y-1">
        <legend>Suggested outcomes</legend>
        {outcomes.map((o, i) => (
          <div key={i} className="space-y-1">
            <input className={field} aria-label="Outcome" value={o.text} onChange={(e) => setOutcomes(outcomes.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
            <span className="flex flex-wrap gap-3 text-xs">
              {OUTCOME_TAGS.map((t) => (
                <label key={t} className="flex items-center gap-1">
                  <input type="checkbox" checked={o.tags.includes(t)} onChange={(e) => setOutcomes(outcomes.map((x, j) => (j === i ? { ...x, tags: e.target.checked ? [...x.tags, t] : x.tags.filter((y) => y !== t) } : x)))} />
                  {TAG[t]}
                </label>
              ))}
            </span>
          </div>
        ))}
        <Button size="sm" variant="ghost" onClick={() => setOutcomes([...outcomes, { text: "", tags: [] }])}>
          Add an outcome
        </Button>
      </fieldset>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> This is my professional advice and I am ready to submit it
      </label>
      <Button size="sm" disabled={!confirm} onClick={() => void act({ action: "submit", id: a.id, sections, outcomes: outcomes.filter((o) => o.text.trim()), qualifiedTeacher: qt || undefined }, "Advice submitted and locked.")}>
        Submit advice
      </Button>
    </div>
  );
}

function Coordinate({ pupilId, d, act }: { pupilId: string; d: Data; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [flags, setFlags] = useState({ hearing: Boolean(d.flags.hearing), vision: Boolean(d.flags.vision), armedForces: Boolean(d.flags.armedForces) });
  const [f, setF] = useState({ adviceType: "", serviceId: "", adviserName: "", adviserEmail: "", familyNominated: false });
  const outstanding = d.statutory.required.filter((t) => !d.advice.some((a) => a.adviceType === t && a.status !== "CANCELLED" && a.status !== "DECLINED"));
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="space-y-2">
        <p className="font-medium">Statutory advice</p>
        <p className="text-[var(--ink-muted)]">
          Needed for this child: {d.statutory.required.map((t) => ADVICE_LABELS[t]).join(", ")}.
          {d.statutory.offered.length ? ` Also offer: ${d.statutory.offered.map((t) => ADVICE_LABELS[t]).join(", ")}.` : ""}
        </p>
        <span className="flex flex-wrap gap-3">
          {(["hearing", "vision", "armedForces"] as const).map((k) => (
            <label key={k} className="flex items-center gap-1">
              <input type="checkbox" checked={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.target.checked })} />
              {k === "hearing" ? "Hearing impairment" : k === "vision" ? "Vision impairment" : "Armed forces family"}
            </label>
          ))}
        </span>
        <Button size="sm" variant="secondary" disabled={!outstanding.length && flags.hearing === Boolean(d.flags.hearing) && flags.vision === Boolean(d.flags.vision)} onClick={() => void act({ action: "statutory", pupilId, ...flags }, "Advice requested from each service.")}>
          Ask for all the statutory advice
        </Button>
      </div>
      <div className="space-y-2">
        <p className="font-medium">Ask one adviser</p>
        <select className={field} value={f.adviceType} onChange={(e) => setF({ ...f, adviceType: e.target.value })} aria-label="Kind of advice">
          <option value="">Kind of advice…</option>
          {ADVICE_TYPES.map((t) => (
            <option key={t} value={t}>
              {ADVICE_LABELS[t]}
            </option>
          ))}
        </select>
        {d.services.length > 0 && (
          <select className={field} value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })} aria-label="Service">
            <option value="">From a listed service, or name someone below…</option>
            {d.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {!f.serviceId && (
          <div className="grid grid-cols-2 gap-2">
            <input className={field} placeholder="Adviser's name" aria-label="Adviser's name" value={f.adviserName} onChange={(e) => setF({ ...f, adviserName: e.target.value })} />
            <input className={field} type="email" placeholder="Adviser's work email" aria-label="Adviser's email" value={f.adviserEmail} onChange={(e) => setF({ ...f, adviserEmail: e.target.value })} />
          </div>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.familyNominated} onChange={(e) => setF({ ...f, familyNominated: e.target.checked })} /> The family asked for this adviser
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={!f.adviceType || (!f.serviceId && (!f.adviserName || !f.adviserEmail))}
          onClick={() =>
            void act({ action: "request", pupilId, adviceType: f.adviceType, familyNominated: f.familyNominated, ...(f.serviceId ? { serviceId: f.serviceId } : { adviserName: f.adviserName, adviserEmail: f.adviserEmail }) }, "Advice requested. Advisers without an account get a secure link.").then(
              (ok) => ok && setF({ adviceType: "", serviceId: "", adviserName: "", adviserEmail: "", familyNominated: false })
            )
          }
        >
          Ask for advice
        </Button>
      </div>
    </Card>
  );
}
