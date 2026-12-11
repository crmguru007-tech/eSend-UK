"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Change = { target: string; op: string; itemRef?: string; field?: string; section?: string; previousValue?: string | null; newValue?: string; reason?: string; evidenceIds?: string[]; evidence: { id: string; label: string }[] };
type Response = { id: string; kind: string; text: string | null; settingName: string | null; settingType: string | null; late: boolean; createdAt: string };
type Consultation = { id: string; settingName: string; sentAt: string; responseText: string | null; respondedAt: string | null; mine: boolean };
type Proposal = {
  id: string;
  status: string;
  reason: string | null;
  effectiveDate: string | null;
  servedAt: string | null;
  responseDueBy: string | null;
  finalDueBy: string | null;
  windowOpen: boolean;
  overdue: boolean;
  outcomeAt: string | null;
  outcomeReason: string | null;
  notice: { outcome: string; recipients: string[]; appealText: string; sendiass: string | null } | null;
  changes: Change[];
  responses: Response[];
  consultations: Consultation[];
  canAuthor: boolean;
  canRespond: boolean;
};
type Evidence = { id: string; filename: string; docType: string | null };

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
const STATUS: Record<string, string> = { DRAFT: "Draft (only council authors see it)", SERVED: "With the family", ISSUED: "Amended plan issued", NOT_AMENDED: "Not amended", WITHDRAWN: "Withdrawn" };
const SETTING_TYPES: Record<string, string> = { MAINSTREAM: "Mainstream school", SPECIAL: "Special school", INDEPENDENT_SPECIAL: "Independent special school", FE_COLLEGE: "Further education college", OTHER: "Other" };
const what = (c: Change) => `${c.target === "outcome" ? "Outcome" : `Provision${c.section ? ` (section ${c.section})` : ""}`}${c.itemRef ? ` ${c.itemRef}` : ""}: ${c.op === "add" ? "new" : c.op === "remove" ? "removed" : `${c.field ?? "wording"} changed`}`;

/** P1 to P3: proposed amendments, the family's 15 days, consultation and the outcome notice. */
export function ProposalsPanel({ pupilId }: { pupilId: string }) {
  const [rows, setRows] = useState<Proposal[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/plans/proposals?pupilId=${pupilId}`);
    if (!r.ok) return;
    const j = await r.json();
    setRows(j.proposals);
    if (j.proposals.some((p: Proposal) => p.canAuthor && p.status === "DRAFT")) {
      const e = await fetch(`/api/attachments?pupilId=${pupilId}&kind=EVIDENCE`);
      if (e.ok) setEvidence((await e.json()).attachments);
    }
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(body: Record<string, unknown>, ok: string, url = "/api/plans/proposals") {
    setMsg(null);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pupilId, ...body }) });
    const j = await r.json().catch(() => ({}));
    setMsg(
      r.ok
        ? ok
        : j.error === "RESPONSE_WINDOW_OPEN"
          ? `The family has until ${day(j.details?.[0] ?? null)} to respond. The window cannot be shortened.`
          : j.error === "CHANGE_REASON_REQUIRED"
            ? "Give a reason for every change before serving the proposals."
            : `Could not do that (${j.error ?? r.status}).`
    );
    void load();
    return r.ok;
  }
  if (!rows.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Proposed changes to the plan</h2>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {rows.map((p) => (
        <Card key={p.id} className="space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{p.servedAt ? `Proposals sent ${day(p.servedAt)}` : "Proposals being prepared"}</strong>
            <span className="flex items-center gap-2">
              {p.overdue && <Badge tone="danger">8-week deadline passed</Badge>}
              <Badge tone={p.status === "SERVED" ? "info" : p.status === "DRAFT" ? "neutral" : "ok"}>{STATUS[p.status] ?? p.status}</Badge>
            </span>
          </div>
          {p.status === "SERVED" && (
            <p>
              {p.windowOpen ? `Responses are open until ${day(p.responseDueBy)} (at least 15 days, counting the day sent as day 1).` : `The response window closed on ${day(p.responseDueBy)}.`} The amended plan, or a notice that it will not be amended, is due by {day(p.finalDueBy)}.
            </p>
          )}
          {p.status === "DRAFT" && p.canAuthor ? (
            <DraftReasons p={p} evidence={evidence} act={act} />
          ) : (
            <ul className="space-y-2">
              {p.changes.map((c, i) => (
                <li key={i} className="rounded-md border border-[var(--line)] p-2">
                  <p className="font-medium">{what(c)}</p>
                  {c.previousValue && <p>Now: {c.previousValue}</p>}
                  {c.newValue && <p>Proposed: {c.newValue}</p>}
                  {c.reason && <p className="text-[var(--ink-muted)]">Why: {c.reason}</p>}
                  {c.evidence.length > 0 && <p className="text-[var(--ink-muted)]">Evidence: {c.evidence.map((e) => e.label).join(", ")}</p>}
                </li>
              ))}
            </ul>
          )}
          {p.canRespond && <Respond p={p} act={act} />}
          {p.responses.length > 0 && (
            <div className="space-y-1">
              <p className="font-medium">Responses</p>
              {p.responses.map((r) => (
                <p key={r.id}>
                  {day(r.createdAt)}: {r.kind === "MEETING" ? "Asked for a meeting" : r.kind === "SETTING" ? `Asked for ${r.settingName} (${SETTING_TYPES[r.settingType ?? ""] ?? r.settingType})` : "Comment"}
                  {r.text ? `: ${r.text}` : ""}
                  {r.late ? " (after the window)" : ""}
                </p>
              ))}
            </div>
          )}
          {p.consultations.length > 0 && p.status !== "DRAFT" && (
            <div className="space-y-1">
              <p className="font-medium">Settings consulted</p>
              {p.consultations.map((c) => (
                <Consult key={c.id} c={c} open={p.status === "SERVED"} act={act} />
              ))}
            </div>
          )}
          {p.canAuthor && p.status === "SERVED" && <Outcome p={p} act={act} />}
          {p.notice && (
            <div className="rounded-md bg-[var(--surface-2,#f5f5f4)] p-2">
              <p>
                {p.notice.outcome === "ISSUED" ? "The amended plan was issued" : `The council decided not to amend the plan: ${p.outcomeReason}`} on {day(p.outcomeAt)}. Sent to: {p.notice.recipients.join(", ")}.
              </p>
              <p className="mt-1">{p.notice.appealText}</p>
              {p.notice.sendiass && <p className="mt-1">Free, impartial advice: {p.notice.sendiass}.</p>}
            </div>
          )}
        </Card>
      ))}
    </section>
  );
}

function DraftReasons({ p, evidence, act }: { p: Proposal; evidence: Evidence[]; act: (b: Record<string, unknown>, ok: string, url?: string) => Promise<boolean> }) {
  const [changes, setChanges] = useState(p.changes.map((c) => ({ ...c, reason: c.reason ?? "", evidenceIds: c.evidenceIds ?? [] })));
  const strip = () => changes.map(({ evidence: _e, ...c }) => c);
  return (
    <div className="space-y-2">
      <p className="text-[var(--ink-muted)]">Give each change its reason and evidence. The family sees exactly this when you serve the proposals; until then only council authors see it.</p>
      {changes.map((c, i) => (
        <div key={i} className="space-y-1 rounded-md border border-[var(--line)] p-2">
          <p className="font-medium">{what(c)}</p>
          {c.previousValue && <p>Now: {c.previousValue}</p>}
          {c.newValue && <p>Proposed: {c.newValue}</p>}
          <textarea className={field} rows={2} placeholder="Reason for this change (needed)" aria-label="Reason for this change" value={c.reason} onChange={(e) => setChanges(changes.map((x, j) => (j === i ? { ...x, reason: e.target.value } : x)))} />
          {evidence.length > 0 && (
            <span className="flex flex-wrap gap-3 text-xs">
              {evidence.map((f) => (
                <label key={f.id} className="flex items-center gap-1">
                  <input type="checkbox" checked={c.evidenceIds.includes(f.id)} onChange={(e) => setChanges(changes.map((x, j) => (j === i ? { ...x, evidenceIds: e.target.checked ? [...x.evidenceIds, f.id] : x.evidenceIds.filter((y) => y !== f.id) } : x)))} />
                  {f.filename}
                </label>
              ))}
            </span>
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void act({ draftId: p.id, changes: strip() }, "Reasons saved.", "/api/plans/drafts")}>
          Save reasons
        </Button>
        <Button
          size="sm"
          disabled={changes.some((c) => !c.reason.trim())}
          onClick={() => void act({ draftId: p.id, changes: strip() }, "Reasons saved.", "/api/plans/drafts").then((ok) => ok && act({ action: "serve", draftId: p.id }, "Proposals served. The family has at least 15 days to respond; the current school is consulted."))}
        >
          Serve the proposals to the family
        </Button>
      </div>
    </div>
  );
}

function Respond({ p, act }: { p: Proposal; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [kind, setKind] = useState("COMMENT");
  const [text, setText] = useState("");
  const [settingName, setSettingName] = useState("");
  const [settingType, setSettingType] = useState("");
  return (
    <div className="space-y-2 rounded-md border border-[var(--line)] p-2">
      <p className="font-medium">Your response</p>
      <p className="text-[var(--ink-muted)]">You can comment on the changes, ask for a meeting, or ask for a particular school or college to be named. You have until {day(p.responseDueBy)}.</p>
      <select className={field} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What you want to do">
        <option value="COMMENT">Comment on the changes</option>
        <option value="MEETING">Ask for a meeting</option>
        <option value="SETTING">Ask for a school or college</option>
      </select>
      {kind === "SETTING" && (
        <div className="grid grid-cols-2 gap-2">
          <input className={field} placeholder="School or college name" aria-label="School or college name" value={settingName} onChange={(e) => setSettingName(e.target.value)} />
          <select className={field} value={settingType} onChange={(e) => setSettingType(e.target.value)} aria-label="Type of setting">
            <option value="">Type…</option>
            {Object.entries(SETTING_TYPES).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </div>
      )}
      <textarea className={field} rows={3} placeholder={kind === "MEETING" ? "Anything you want to cover (optional)" : "What you want to say"} aria-label="Your response" value={text} onChange={(e) => setText(e.target.value)} />
      <Button
        size="sm"
        disabled={(kind === "COMMENT" && !text.trim()) || (kind === "SETTING" && (!settingName.trim() || !settingType))}
        onClick={() => void act({ action: "respond", draftId: p.id, kind, text, settingName, settingType }, "Sent to the council.").then((ok) => ok && (setText(""), setSettingName(""), setSettingType("")))}
      >
        Send
      </Button>
    </div>
  );
}

function Consult({ c, open, act }: { c: Consultation; open: boolean; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  return (
    <div>
      <p>
        {c.settingName}, consulted {day(c.sentAt)}: {c.responseText ? `"${c.responseText}" (${day(c.respondedAt)})` : "no response yet"}
      </p>
      {c.mine && open && !c.responseText && (
        <div className="flex gap-2">
          <input className={field} placeholder="Your school's response" aria-label="Your school's response" value={text} onChange={(e) => setText(e.target.value)} />
          <Button size="sm" variant="secondary" disabled={!text.trim()} onClick={() => void act({ action: "consult", consultationId: c.id, text }, "Response sent to the council.")}>
            Send
          </Button>
        </div>
      )}
    </div>
  );
}

function Outcome({ p, act }: { p: Proposal; act: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [reason, setReason] = useState(p.reason ?? "");
  const [effectiveDate, setEffectiveDate] = useState(p.effectiveDate?.slice(0, 10) ?? "");
  const [healthBody, setHealthBody] = useState("");
  const [declineReason, setDeclineReason] = useState("");
  return (
    <div className="space-y-2 rounded-md border border-[var(--line)] p-2">
      <p className="font-medium">Outcome (8 weeks from serving)</p>
      <input className={field} placeholder="Health commissioning body to send the outcome to (e.g. the ICB)" aria-label="Health commissioning body" value={healthBody} onChange={(e) => setHealthBody(e.target.value)} />
      <textarea className={field} rows={2} placeholder="Reason for the amendment" aria-label="Reason for the amendment" value={reason} onChange={(e) => setReason(e.target.value)} />
      <label className="block">
        Effective date
        <input type="date" className={field} value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
      </label>
      <Button size="sm" disabled={p.windowOpen || !reason.trim() || !effectiveDate} onClick={() => void act({ action: "issue", draftId: p.id, reason, effectiveDate, healthBody }, "Amended plan issued and the notice sent.")}>
        {p.windowOpen ? `Issue (from ${day(p.responseDueBy)})` : "Issue the amended plan"}
      </Button>
      <div className="flex gap-2 border-t border-[var(--line)] pt-2">
        <input className={field} placeholder="Why the plan will not be amended" aria-label="Why the plan will not be amended" value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} />
        <Button size="sm" variant="ghost" disabled={!declineReason.trim()} onClick={() => void act({ action: "decline", draftId: p.id, reason: declineReason, healthBody }, "Notice sent: the plan will not be amended.")}>
          Do not amend
        </Button>
      </div>
    </div>
  );
}
