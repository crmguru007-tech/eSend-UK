"use client";

import { WhyDue } from "@/components/ui/WhyDue";
import { useCallback, useEffect, useState } from "react";
import { ReviewStatutory } from "./ReviewStatutory";
import { ReviewWorkflow } from "./ReviewWorkflow";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { ratingLabel } from "@/lib/ratings";
import { DECISION_RIGHTS, OUTCOME_PROGRESS, PLAN_SECTIONS, PROVISION_EFFECTIVE, RECOMMENDATION_LABELS, needsPfa, type MeetingRecord, type Recommendation } from "@/lib/review-rules";

type Contribution = { id: string; contributor: string; kind: string; dueDate: string | null; receivedAt: string | null; status: string; body: string | null };
type Snapshot = {
  provision?: { ref: string; wording: string; frequency: string | null; delivered: number; notDelivered: number; reasons: string[]; rateText?: string | null; gapGroups?: string[] }[];
  outcomes?: { ref: string; wording: string; target: string | null; latestRating: string | null }[];
  unrecordedSessions?: number;
  outstanding?: string[];
  attendance?: { percent: number; period: string; source: string } | null;
};
type Pack = {
  id: string;
  meetingDate: string | null;
  status: string;
  circulateBy: string | null;
  schoolReportBy: string | null;
  laDecisionBy: string | null;
  decisionLetterDate: string | null;
  appealDeadline: string | null;
  postponedFrom: string | null;
  postponedReason: string | null;
  snapshotJson: Snapshot | null;
  contributions: Contribution[];
  heldAt: string | null;
  meetingRecordJson: MeetingRecord | null;
  attendanceJson: { percent: number; period: string; source: string } | null;
  recommendation: Recommendation | null;
  reportSentAt: string | null;
  laDecision: Recommendation | null;
  laDecisionAt: string | null;
  laDecisionNote: string | null;
};
export type PlanItems = { yearGroup: string | null; outcomes: { ref: string; wording: string }[]; provision: { ref: string; wording: string }[] };
export type ContributorOption = { userId: string; name: string; kind: string };

const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "not set");
const KIND_LABEL: Record<string, string> = { PARENT: "Family", PUPIL: "Pupil's views", SCHOOL: "School", PROFESSIONAL: "Professional" };

export function ReviewsPanel({ pupilId, contributorOptions, planItems }: { pupilId: string; contributorOptions: ContributorOption[]; planItems: PlanItems }) {
  const [packs, setPacks] = useState<Pack[]>([]);
  const [lead, setLead] = useState(false);
  const [laDecide, setLaDecide] = useState(false);
  const [files, setFiles] = useState<Record<string, { id: string; filename: string }[]>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/reviews?pupilId=${pupilId}`);
    if (!res.ok) return;
    const d = await res.json();
    setPacks(d.packs);
    setLead(d.lead);
    setLaDecide(Boolean(d.laDecide));
    setFiles(d.files ?? {});
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(body: Record<string, unknown>, ok: string, url = "/api/reviews") {
    setMsg(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setMsg(res.ok ? ok : Array.isArray(d.details) && d.details.length ? `Not saved yet: ${d.details.join("; ")}.` : `Could not do that (${d.error ?? res.status}).`);
    void load();
    return res.ok;
  }

  if (!lead && packs.length === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Annual reviews</h2>
      {lead && <NewReview options={contributorOptions} onCreate={(b) => act({ action: "create", pupilId, ...b }, "Review set up.")} />}
      {msg && <p className="text-sm text-[var(--ink-muted)]">{msg}</p>}
      {packs.map((p) => (
        <Card key={p.id} className="space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>Review meeting {day(p.meetingDate)}</strong>
            <span className="flex gap-1">
              {p.postponedFrom && <Badge tone="warn">moved from {day(p.postponedFrom)}</Badge>}
              <Badge tone={p.laDecision ? "ok" : p.status === "FROZEN" || p.heldAt ? "info" : "neutral"}>{stageLabel(p)}</Badge>
              {lead && p.status === "FROZEN" && (
                <span className="text-xs">
                  <a className="underline" href={`/api/reviews/${p.id}/export?format=docx`}>Word</a>{" · "}
                  <a className="underline" href={`/api/reviews/${p.id}/export?format=html`} target="_blank" rel="noopener">Print or PDF</a>
                </span>
              )}
            </span>
          </div>
          {p.postponedReason && <p className="text-[var(--ink-muted)]">Reason for moving: {p.postponedReason}</p>}
          {lead && (
            <p className="text-[var(--ink-muted)]">
              Planning dates (defaults, to be confirmed): circulate by {day(p.circulateBy)}<WhyDue rule="REVIEW_CIRCULATE" />, school report to LA by {day(p.schoolReportBy)}<WhyDue rule="REVIEW_REPORT" />, LA decision expected by {day(p.laDecisionBy)}<WhyDue rule="REVIEW_DECISION" />.
            </p>
          )}
          <ul className="space-y-2">
            {p.contributions.map((c) => (
              <ContributionRow key={c.id} c={c} lead={lead} frozen={p.status === "FROZEN"} act={act} files={files[c.id] ?? []} />
            ))}
          </ul>
          {lead && <LeadTools pack={p} options={contributorOptions} act={act} />}
          <ReviewStatutory packId={p.id} staff={contributorOptions.filter((o) => o.kind === "SCHOOL").map((o) => ({ id: o.userId, name: o.name }))} />
          <ReviewWorkflow packId={p.id} />
          {p.snapshotJson && <SnapshotView s={p.snapshotJson} />}
          {lead && !p.reportSentAt && <MeetingRecordForm pack={p} items={planItems} act={act} />}
          {p.meetingRecordJson && <MeetingSummary r={p.meetingRecordJson} />}
          {p.meetingRecordJson && (lead || p.reportSentAt) && (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span>{p.reportSentAt ? `Review report sent ${day(p.reportSentAt)}:` : "Review report (preview):"}</span>
              <a className="underline" href={`/api/reviews/${p.id}/report?format=docx`}>Word</a>
              <a className="underline" href={`/api/reviews/${p.id}/report?format=html`} target="_blank" rel="noopener">Print or PDF</a>
              {lead && !p.reportSentAt && (
                <Button size="sm" onClick={() => void act({ action: "sendReport", packId: p.id }, "Report signed off, sent to the LA and everyone invited, and locked.")}>
                  Send report to the LA and everyone invited (after sign-off)
                </Button>
              )}
            </div>
          )}
          {laDecide && p.heldAt && !p.laDecision && <DecisionForm pack={p} act={act} />}
          {p.laDecision && (
            <div className="space-y-1 rounded-md border border-[var(--line)] p-2">
              <p>
                <strong>LA decision:</strong> {RECOMMENDATION_LABELS[p.laDecision]} (recorded {day(p.laDecisionAt)}).{p.laDecisionNote ? ` ${p.laDecisionNote}` : ""}
              </p>
              <p className="text-[var(--ink-muted)]">{DECISION_RIGHTS[p.laDecision]}</p>
            </div>
          )}
          {p.decisionLetterDate && p.laDecision !== "AMEND" && (
            <p className="rounded-md bg-[var(--surface-2,#f5f5f4)] p-2">
              LA decision letter dated {day(p.decisionLetterDate)}. For information: a decision can usually be appealed within two months of the letter (around {day(p.appealDeadline)}). This is not legal advice; the letter itself gives the deadline.<WhyDue rule="APPEAL" />
            </p>
          )}
        </Card>
      ))}
    </section>
  );
}

function stageLabel(p: Pack) {
  if (p.laDecision) return "LA has decided";
  if (p.reportSentAt) return "report sent, waiting for LA decision";
  if (p.heldAt) return "meeting held";
  return p.status === "FROZEN" ? "pack circulated" : "being prepared";
}

function MeetingSummary({ r }: { r: MeetingRecord }) {
  return (
    <details className="rounded-md border border-[var(--line)] p-2">
      <summary className="cursor-pointer font-medium">
        Meeting held {day(r.heldAt)}: recommendation to {RECOMMENDATION_LABELS[r.recommendation].toLowerCase()}
      </summary>
      <div className="mt-2 space-y-1">
        <p>Attended: {r.attendees.join(", ")}</p>
        {r.invitedAbsent.length > 0 && <p>Invited but absent: {r.invitedAbsent.join(", ")}</p>}
        <p>How the child took part: {r.childParticipation}</p>
        {r.childViews && <p>Child&apos;s views: {r.childViews}</p>}
        {r.parentViews && <p>Parents&apos; views: {r.parentViews}</p>}
        {r.outcomes.map((o) => (
          <p key={o.ref}>
            <strong>{o.ref}</strong>: {OUTCOME_PROGRESS[o.progress]}
            {o.note ? ` (${o.note})` : ""}
          </p>
        ))}
        {r.provision.map((o) => (
          <p key={o.ref}>
            <strong>{o.ref}</strong>: {PROVISION_EFFECTIVE[o.effective]}
            {o.note ? ` (${o.note})` : ""}
          </p>
        ))}
        {r.pfaDiscussion && <p>Preparing for adulthood: {r.pfaDiscussion}</p>}
        {r.amendments.map((a, i) => (
          <p key={i}>
            Proposed change to section {a.section}: {a.proposed} (reason: {a.reason}
            {a.evidence ? `; evidence: ${a.evidence}` : ""})
          </p>
        ))}
        {r.ceaseReasons && <p>Reasons to cease: {r.ceaseReasons}</p>}
      </div>
    </details>
  );
}

function MeetingRecordForm({ pack, items, act }: { pack: Pack; items: PlanItems; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const prev = pack.meetingRecordJson;
  const [open, setOpen] = useState(false);
  const [heldAt, setHeldAt] = useState(prev?.heldAt.slice(0, 10) ?? pack.meetingDate?.slice(0, 10) ?? "");
  const [attendees, setAttendees] = useState(prev?.attendees.join(", ") ?? "");
  const [absent, setAbsent] = useState(prev?.invitedAbsent.join(", ") ?? "");
  const [participation, setParticipation] = useState(prev?.childParticipation ?? "");
  const [childViews, setChildViews] = useState(prev?.childViews ?? "");
  const [parentViews, setParentViews] = useState(prev?.parentViews ?? "");
  const [outcomes, setOutcomes] = useState<Record<string, { progress: string; note: string }>>(Object.fromEntries((prev?.outcomes ?? []).map((o) => [o.ref, { progress: o.progress, note: o.note }])));
  const [provision, setProvision] = useState<Record<string, { effective: string; note: string }>>(Object.fromEntries((prev?.provision ?? []).map((o) => [o.ref, { effective: o.effective, note: o.note }])));
  const [pfa, setPfa] = useState(prev?.pfaDiscussion ?? "");
  const [rec, setRec] = useState<string>(prev?.recommendation ?? "");
  const [amendments, setAmendments] = useState(prev?.amendments.length ? prev.amendments : [{ section: "", proposed: "", reason: "", evidence: "" }]);
  const [ceaseReasons, setCeaseReasons] = useState(prev?.ceaseReasons ?? "");
  if (!open)
    return (
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {prev ? "Correct the meeting record" : "Record the review meeting"}
      </Button>
    );
  const area = `${field} w-full`;
  return (
    <Card className="space-y-3 p-3 text-sm">
      <p className="font-medium">Review meeting record</p>
      <label className="flex items-center gap-2">
        Held on <input type="date" className={field} value={heldAt} onChange={(e) => setHeldAt(e.target.value)} />
      </label>
      <label className="block">
        Who attended (comma separated)
        <input className={area} value={attendees} onChange={(e) => setAttendees(e.target.value)} />
      </label>
      <label className="block">
        Invited but did not attend
        <input className={area} value={absent} onChange={(e) => setAbsent(e.target.value)} />
      </label>
      <label className="block">
        How the child or young person took part
        <input className={area} value={participation} onChange={(e) => setParticipation(e.target.value)} placeholder="For example: attended the first part with their TA; views shared through a drawing" />
      </label>
      <label className="block">
        Their views
        <textarea className={area} rows={2} value={childViews} onChange={(e) => setChildViews(e.target.value)} />
      </label>
      <label className="block">
        Parents&apos; or carers&apos; views
        <textarea className={area} rows={2} value={parentViews} onChange={(e) => setParentViews(e.target.value)} />
      </label>
      {items.outcomes.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="font-medium">Progress towards each outcome</legend>
          {items.outcomes.map((o) => (
            <div key={o.ref} className="flex flex-wrap items-center gap-2">
              <span className="w-12 font-medium">{o.ref}</span>
              <select aria-label={`Progress for ${o.ref}`} className={field} value={outcomes[o.ref]?.progress ?? ""} onChange={(e) => setOutcomes({ ...outcomes, [o.ref]: { note: outcomes[o.ref]?.note ?? "", progress: e.target.value } })}>
                <option value="">Choose…</option>
                {Object.entries(OUTCOME_PROGRESS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <input aria-label={`Note for ${o.ref}`} className={`${field} flex-1`} placeholder="Note" value={outcomes[o.ref]?.note ?? ""} onChange={(e) => setOutcomes({ ...outcomes, [o.ref]: { progress: outcomes[o.ref]?.progress ?? "", note: e.target.value } })} />
            </div>
          ))}
        </fieldset>
      )}
      {items.provision.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="font-medium">Was each provision effective?</legend>
          {items.provision.map((o) => (
            <div key={o.ref} className="flex flex-wrap items-center gap-2">
              <span className="w-12 font-medium">{o.ref}</span>
              <select aria-label={`Effectiveness of ${o.ref}`} className={field} value={provision[o.ref]?.effective ?? ""} onChange={(e) => setProvision({ ...provision, [o.ref]: { note: provision[o.ref]?.note ?? "", effective: e.target.value } })}>
                <option value="">Choose…</option>
                {Object.entries(PROVISION_EFFECTIVE).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <input aria-label={`Note for ${o.ref}`} className={`${field} flex-1`} placeholder="Note" value={provision[o.ref]?.note ?? ""} onChange={(e) => setProvision({ ...provision, [o.ref]: { effective: provision[o.ref]?.effective ?? "", note: e.target.value } })} />
            </div>
          ))}
        </fieldset>
      )}
      <label className="block">
        Preparing for adulthood {needsPfa(items.yearGroup) ? "(required from Year 9)" : "(optional before Year 9)"}
        <textarea className={area} rows={2} value={pfa} onChange={(e) => setPfa(e.target.value)} placeholder="Employment, independent living, community, health" />
      </label>
      <fieldset className="space-y-1">
        <legend className="font-medium">Recommendation to the LA</legend>
        {Object.entries(RECOMMENDATION_LABELS).map(([k, v]) => (
          <label key={k} className="flex items-center gap-2">
            <input type="radio" name={`rec-${pack.id}`} checked={rec === k} onChange={() => setRec(k)} /> {v}
          </label>
        ))}
      </fieldset>
      {rec === "AMEND" && (
        <fieldset className="space-y-2">
          <legend className="font-medium">Proposed changes</legend>
          {amendments.map((a, i) => (
            <div key={i} className="grid gap-1 sm:grid-cols-[5rem_1fr_1fr_1fr]">
              <select aria-label="Section" className={field} value={a.section} onChange={(e) => setAmendments(amendments.map((x, j) => (j === i ? { ...x, section: e.target.value } : x)))}>
                <option value="">Section</option>
                {PLAN_SECTIONS.map((sec) => (
                  <option key={sec} value={sec}>{sec}</option>
                ))}
              </select>
              <input aria-label="Proposed change" className={field} placeholder="Proposed change" value={a.proposed} onChange={(e) => setAmendments(amendments.map((x, j) => (j === i ? { ...x, proposed: e.target.value } : x)))} />
              <input aria-label="Reason" className={field} placeholder="Reason" value={a.reason} onChange={(e) => setAmendments(amendments.map((x, j) => (j === i ? { ...x, reason: e.target.value } : x)))} />
              <input aria-label="Evidence" className={field} placeholder="Evidence" value={a.evidence} onChange={(e) => setAmendments(amendments.map((x, j) => (j === i ? { ...x, evidence: e.target.value } : x)))} />
            </div>
          ))}
          <button className="text-xs underline" onClick={() => setAmendments([...amendments, { section: "", proposed: "", reason: "", evidence: "" }])}>
            Add another change
          </button>
        </fieldset>
      )}
      {rec === "CEASE" && (
        <label className="block">
          Reasons to cease
          <textarea className={area} rows={2} value={ceaseReasons} onChange={(e) => setCeaseReasons(e.target.value)} />
        </label>
      )}
      <Button
        size="sm"
        onClick={async () => {
          const ok = await act(
            {
              action: "recordMeeting",
              packId: pack.id,
              record: {
                heldAt,
                attendees,
                invitedAbsent: absent,
                childParticipation: participation,
                childViews,
                parentViews,
                outcomes: Object.entries(outcomes).map(([ref, v]) => ({ ref, ...v })),
                provision: Object.entries(provision).map(([ref, v]) => ({ ref, ...v })),
                pfaDiscussion: pfa,
                recommendation: rec,
                amendments,
                ceaseReasons,
              },
            },
            "Meeting record saved."
          );
          if (ok) setOpen(false);
        }}
      >
        Save meeting record
      </Button>
    </Card>
  );
}

function DecisionForm({ pack, act }: { pack: Pack; act: (b: Record<string, unknown>, ok: string, url?: string) => Promise<boolean> }) {
  const [decision, setDecision] = useState<string>(pack.recommendation ?? "");
  const [note, setNote] = useState("");
  const [letterDate, setLetterDate] = useState("");
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p className="font-medium">Record the LA&apos;s decision</p>
      <p className="text-xs text-[var(--ink-muted)]">The review recommended: {pack.recommendation ? RECOMMENDATION_LABELS[pack.recommendation].toLowerCase() : "not recorded"}. The family and school are told straight away.</p>
      {Object.entries(RECOMMENDATION_LABELS).map(([k, v]) => (
        <label key={k} className="flex items-center gap-2">
          <input type="radio" name={`dec-${pack.id}`} checked={decision === k} onChange={() => setDecision(k)} /> {v}
        </label>
      ))}
      <label className="flex items-center gap-2">
        Letter date <input type="date" className={field} value={letterDate} onChange={(e) => setLetterDate(e.target.value)} />
      </label>
      <textarea className={`${field} w-full`} rows={2} placeholder="Note for the family and school (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button size="sm" disabled={!decision} onClick={() => void act({ decision, note, letterDate: letterDate || undefined }, "Decision recorded.", `/api/reviews/${pack.id}/decision`)}>
        Record decision
      </Button>
    </Card>
  );
}

function ContributionRow({ c, lead, frozen, act, files }: { c: Contribution; lead: boolean; frozen: boolean; act: (b: Record<string, unknown>, ok: string, url?: string) => Promise<boolean>; files: { id: string; filename: string }[] }) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileMsg, setFileMsg] = useState<string | null>(null);
  async function upload() {
    if (!file) return true;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "REVIEW_CONTRIBUTION");
    fd.append("contributionId", c.id);
    const r = await fetch("/api/attachments", { method: "POST", body: fd });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setFileMsg(`The file was not accepted: ${String(d.error ?? r.status).replace(/_/g, " ").toLowerCase()}. PDF, Word or photos up to 10 MB.`);
      return false;
    }
    return true;
  }
  const [open, setOpen] = useState(false);
  const tone = c.status === "RECEIVED" ? "ok" : c.status === "OVERDUE" ? "danger" : "warn";
  return (
    <li className="rounded-md border border-[var(--line)] p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>{c.contributor}</strong> <span className="text-[var(--ink-muted)]">{KIND_LABEL[c.kind] ?? c.kind} · due {day(c.dueDate)}</span>
        </span>
        <Badge tone={tone}>{c.status === "RECEIVED" ? `received ${day(c.receivedAt)}` : c.status.toLowerCase()}</Badge>
      </div>
      {c.body && <p className="mt-1 whitespace-pre-wrap">{c.body}</p>}
      {files.length > 0 && (
        <ul className="mt-1 text-xs">
          {files.map((f) => (
            <li key={f.id}>
              <a className="underline" href={`/api/attachments/${f.id}`}>
                {f.filename}
              </a>
            </li>
          ))}
        </ul>
      )}
      {(!frozen || lead) && c.status !== "RECEIVED" && (
        <div className="mt-2">
          {!open ? (
            <button className="text-xs underline" onClick={() => setOpen(true)}>
              {lead ? (frozen ? "Record what they sent (added as a late addendum)" : "Record what they sent") : "Write your contribution"}
            </button>
          ) : (
            <div className="space-y-2">
              <textarea className={`${field} w-full`} rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={lead ? "Paste or summarise the contribution" : "What is going well, what is hard, and what you would like to change"} />
              <Button
                size="sm"
                disabled={!text.trim()}
                onClick={async () => {
                  if (!lead && !(await upload())) return;
                  const ok = await act({ action: "receive", contributionId: c.id, body: text }, "Saved.", lead ? "/api/reviews" : "/api/reviews/contribute");
                  if (ok) setOpen(false);
                }}
              >
                Send
              </Button>
              {!lead && (
                <label className="block text-xs">
                  Add a file (optional): <input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </label>
              )}
              {fileMsg && <p className="text-xs text-red-700">{fileMsg}</p>}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function NewReview({ options, onCreate }: { options: ContributorOption[]; onCreate: (b: Record<string, unknown>) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [meetingDate, setMeetingDate] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  const [due, setDue] = useState("");
  if (!open) return <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Set up a review</Button>;
  return (
    <Card className="space-y-2 p-3 text-sm">
      <label className="flex items-center gap-2">
        Meeting date <input type="date" className={field} value={meetingDate} onChange={(e) => setMeetingDate(e.target.value)} />
      </label>
      <label className="flex items-center gap-2">
        Contributions due <input type="date" className={field} value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <fieldset className="space-y-1">
        <legend className="font-medium">Ask for contributions from</legend>
        {options.map((o) => (
          <label key={o.userId} className="flex items-center gap-2">
            <input type="checkbox" checked={picked.includes(o.userId)} onChange={(e) => setPicked(e.target.checked ? [...picked, o.userId] : picked.filter((x) => x !== o.userId))} />
            {o.name} <span className="text-[var(--ink-muted)]">({KIND_LABEL[o.kind] ?? o.kind})</span>
          </label>
        ))}
        <input className={`${field} w-full`} placeholder="Others without an account, comma separated (e.g. Educational psychologist)" value={extra} onChange={(e) => setExtra(e.target.value)} />
      </fieldset>
      <Button
        size="sm"
        disabled={!meetingDate}
        onClick={async () => {
          const contributors = [
            ...options.filter((o) => picked.includes(o.userId)).map((o) => ({ name: o.name, kind: o.kind, userId: o.userId, dueDate: due || undefined })),
            ...extra.split(",").map((s) => s.trim()).filter(Boolean).map((name) => ({ name, kind: "PROFESSIONAL", dueDate: due || undefined })),
            { name: "Pupil's views", kind: "PUPIL", dueDate: due || undefined },
          ];
          if (await onCreate({ meetingDate, contributors })) setOpen(false);
        }}
      >
        Create review
      </Button>
    </Card>
  );
}

function LeadTools({ pack, options, act }: { pack: Pack; options: ContributorOption[]; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [mode, setMode] = useState<"postpone" | "letter" | "add" | "attendance" | null>(null);
  const [percent, setPercent] = useState(pack.attendanceJson ? String(pack.attendanceJson.percent) : "");
  const [period, setPeriod] = useState(pack.attendanceJson?.period ?? "");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [who, setWho] = useState("");
  return (
    <div className="space-y-2 border-t border-[var(--line)] pt-2">
      <div className="flex flex-wrap gap-3 text-xs">
        {pack.status !== "FROZEN" && (
          <>
            <button className="underline" onClick={() => setMode("add")}>Add contributor</button>
            <button className="underline" onClick={() => setMode("attendance")}>
              {pack.attendanceJson ? `Attendance: ${pack.attendanceJson.percent}%` : "Add attendance"}
            </button>
            <span className="text-[var(--ink-muted)]">To circulate the pack, use the checklist under &ldquo;Review steps&rdquo; below.</span>
          </>
        )}
        <button className="underline" onClick={() => setMode("postpone")}>Move meeting</button>
        <button className="underline" onClick={() => setMode("letter")}>Record LA decision letter</button>
      </div>
      {mode === "add" && (
        <div className="flex flex-wrap gap-2">
          <select className={field} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose…</option>
            {options.map((o) => (
              <option key={o.userId} value={o.userId}>
                {o.name}
              </option>
            ))}
          </select>
          <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
          <Button
            size="sm"
            disabled={!who}
            onClick={() => {
              const o = options.find((x) => x.userId === who)!;
              void act({ action: "addContributor", packId: pack.id, contributor: { name: o.name, kind: o.kind, userId: o.userId, dueDate: date || undefined } }, "Added.").then(() => setMode(null));
            }}
          >
            Add
          </Button>
        </div>
      )}
      {mode === "attendance" && (
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="Attendance percentage" type="number" min={0} max={100} step={0.1} className={`${field} w-24`} value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="%" />
          <input aria-label="Period" className={field} value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="Period, e.g. Sept 2026 to Feb 2027" />
          <Button size="sm" disabled={!percent || !period.trim()} onClick={() => void act({ action: "setAttendance", packId: pack.id, percent: Number(percent), period }, "Attendance saved.").then(() => setMode(null))}>
            Save
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void act({ action: "setAttendance", packId: pack.id, fromMis: true }, "Attendance taken from the school MIS.").then(() => setMode(null))}>
            Use the MIS figure
          </Button>
        </div>
      )}
      {(mode === "postpone" || mode === "letter") && (
        <div className="flex flex-wrap gap-2">
          <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
          {mode === "postpone" && <input className={field} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />}
          <Button
            size="sm"
            disabled={!date || (mode === "postpone" && !reason.trim())}
            onClick={() =>
              void act(mode === "postpone" ? { action: "postpone", packId: pack.id, meetingDate: date, reason } : { action: "decisionLetter", packId: pack.id, date }, "Saved.").then(() => setMode(null))
            }
          >
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

function SnapshotView({ s }: { s: Snapshot }) {
  return (
    <details className="rounded-md border border-[var(--line)] p-2">
      <summary className="cursor-pointer font-medium">Circulated pack</summary>
      <div className="mt-2 space-y-2">
        <p className="text-xs text-[var(--ink-muted)]">Built from approved records only. It does not change the EHCP.</p>
        {s.provision?.map((p) => (
          <p key={p.ref}>
            <strong>{p.ref}</strong> {p.wording} ({p.frequency ?? "frequency not stated"}): {p.rateText ?? `delivered ${p.delivered}, not delivered ${p.notDelivered}`}
            {(p.gapGroups?.length ? p.gapGroups : p.reasons).length > 0 && ` (${(p.gapGroups?.length ? p.gapGroups : p.reasons).join(", ")})`}
          </p>
        ))}
        {s.outcomes?.map((o) => (
          <p key={o.ref}>
            <strong>{o.ref}</strong> {o.wording}: {o.latestRating ? `latest rating: ${ratingLabel(o.latestRating)}` : "no rating yet"}
          </p>
        ))}
        {!!s.unrecordedSessions && <p>Sessions with no record: {s.unrecordedSessions}</p>}
        {s.attendance && <p>Attendance: {s.attendance.percent}% ({s.attendance.period})</p>}
        {!!s.outstanding?.length && <p>Not received when circulated: {s.outstanding.join(", ")}</p>}
      </div>
    </details>
  );
}
