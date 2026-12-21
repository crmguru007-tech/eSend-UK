"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { CHANNELS, CHANNEL_LABELS, REQUEST_CONSENT_PURPOSES, ROUTE_INFO, VIEW_SECTIONS, routeSections, type ReadinessItem, type RequestRoute } from "@/lib/request-rules";

type Prompt = { kind: string; text: string; message?: string };
type Req = {
  id: string;
  route: RequestRoute;
  status: string;
  editable: boolean;
  mine: boolean;
  onBehalfOfUserId: string | null;
  sectionsJson: Record<string, string> | null;
  familyInformed: boolean | null;
  familyInformedAt: string | null;
  familyView: string | null;
  laName: string | null;
  submittedAt: string | null;
  channel: string | null;
  recipient: string | null;
  reference: string | null;
  acknowledgedAt: string | null;
  decisionDueBy: string | null;
  possibleDuplicatesJson: { pupilId: string; why: string[] }[] | null;
  tracker: { stage: string; plain: string; who: string; next: { label: string; due: string | null } | null; prompts: Prompt[] };
  readiness: ReadinessItem[] | null;
  /** 360 feedback (video 11): a school request goes to the council only when collated and agreed */
  school?: { blockers: string[]; checks: { key: string; label: string; done: boolean }[]; contributorsNotifiedAt: string | null } | null;
  sections?: { id: string; text: string; required?: boolean }[];
  laDirectoryId: string | null;
  previousRequestId: string | null;
  referralOutcome: string | null;
  intake?: string | null;
  secureEmail?: { available: boolean; to?: string; laName?: string; reason?: string } | null;
  requesterName?: string | null;
  letters: { id: string; kind: string; letterDate: string; attachmentId: string | null; note: string | null; reportedByRequester: boolean }[];
};
type Person = { id: string; name: string; role: string };
type Data = { case: { status: string } | null; requests: Req[]; routes: RequestRoute[]; mode: string; family: Person[]; invitable: Person[]; directory?: { id: string; name: string }[] };
const LETTER_LABELS: Record<string, string> = {
  ACKNOWLEDGEMENT: "Acknowledgement",
  CONSIDERING: "The council is considering it",
  DECISION_ASSESS: "Decision: will assess",
  DECISION_NOT_ASSESS: "Decision: will not assess",
  DECISION_ISSUE: "Decision: will issue a plan",
  DECISION_NOT_ISSUE: "Decision: will not issue a plan",
  REFERRAL_NOT_PROCEEDING: "Not proceeding with the referral",
  OTHER: "Other letter",
};

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

/** Epic T: the request for an EHC needs assessment, its tracker, and the views and consent it uses. */
export function RequestPanel({ pupilId, isFamily, isStaffLead, isLa = false }: { pupilId: string; isFamily: boolean; isStaffLead: boolean; isLa?: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/requests?pupilId=${pupilId}`);
    if (r.ok) setD(await r.json());
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(body: Record<string, unknown>, ok: string | null) {
    setMsg(null);
    const r = await fetch("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (ok || !r.ok)
      setMsg(
        r.ok
          ? ok
          : j.error === "REQUEST_EXISTS"
            ? "There is already an open request for this child; it is shown below."
            : j.error === "NOT_READY_TO_SEND"
              ? `Not ready to send to the council yet: ${(j.blockers as string[]).join(". ")}.`
              : `Could not do that (${j.error ?? r.status}).`
      );
    void load();
    return r.ok;
  }

  if (!d || (!d.requests.length && !d.routes.length && !isLa)) return null;
  const open = d.requests.find((r) => r.status !== "WITHDRAWN");
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Request for an EHC needs assessment</h2>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {d.requests.map((r) => (
        <RequestCard key={r.id} r={r} d={d} act={act} canRecordLetters={d.mode === "NATIVE" ? isLa : !isLa && (r.mine || r.editable || isFamily || isStaffLead)} onLetter={(m) => { setMsg(m); void load(); }} />
      ))}
      {!open && d.routes.length > 0 && d.case?.status !== "FINAL_ISSUED" && <StartRequest d={d} staff={!isFamily} act={(b) => act({ action: "create", pupilId, ...b }, "Draft started. It saves as you type.")} />}
      {isLa && !open && d.case?.status !== "FINAL_ISSUED" && <PaperRequest pupilId={pupilId} onDone={(m) => { setMsg(m); void load(); }} />}
      {(isFamily || isStaffLead) && d.routes.length > 0 && d.case?.status !== "FINAL_ISSUED" && (
        <>
          {isFamily && <ViewsForm pupilId={pupilId} />}
          <RequestConsent pupilId={pupilId} isFamily={isFamily} />
        </>
      )}
    </section>
  );
}

function StartRequest({ d, staff, act }: { d: Data; staff: boolean; act: (b: Record<string, unknown>) => Promise<boolean> }) {
  const [route, setRoute] = useState<RequestRoute>(d.routes[0]);
  const [onBehalf, setOnBehalf] = useState("");
  const [authority, setAuthority] = useState("");
  const needsBehalf = staff && (route === "R1" || route === "R2");
  return (
    <Card className="space-y-2 p-4 text-sm">
      <p>Start a request. Nothing is sent until you choose to send it, and missing evidence never stops a request.</p>
      <select className={field} value={route} onChange={(e) => setRoute(e.target.value as RequestRoute)} aria-label="Route">
        {d.routes.map((r) => (
          <option key={r} value={r}>
            {ROUTE_INFO[r].label}: {ROUTE_INFO[r].who}
          </option>
        ))}
      </select>
      <p className="text-[var(--ink-muted)]">{ROUTE_INFO[route].legal}</p>
      {needsBehalf && (
        <label className="block">
          On behalf of (they stay the person with the right to request)
          <select className={field} value={onBehalf} onChange={(e) => setOnBehalf(e.target.value)}>
            <option value="">Choose…</option>
            {d.family.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {route === "R3" && (
        <label className="block">
          Your authority to act (deputyship, lasting power of attorney) and the evidence you hold
          <textarea className={field} rows={2} value={authority} onChange={(e) => setAuthority(e.target.value)} />
        </label>
      )}
      <Button size="sm" onClick={() => void act({ route, ...(onBehalf ? { onBehalfOfUserId: onBehalf } : {}), ...(authority ? { authorityText: authority } : {}) })}>
        Start a draft
      </Button>
    </Card>
  );
}

function RequestCard({ r, d, act, canRecordLetters, onLetter }: { r: Req; d: Data; act: (b: Record<string, unknown>, ok: string | null) => Promise<boolean>; canRecordLetters: boolean; onLetter: (m: string) => void }) {
  const [sections, setSections] = useState<Record<string, string>>(r.sectionsJson ?? {});
  const [saved, setSaved] = useState<string | null>(null);
  const dirty = useRef(false);
  const latest = useRef({ sections, act });
  latest.current = { sections, act };
  // INIT-07: autosave at least every 30 seconds while editing (every 15 here), and when leaving a box.
  useEffect(() => {
    if (!r.editable) return;
    const t = setInterval(() => {
      if (!dirty.current) return;
      dirty.current = false;
      void latest.current.act({ action: "save", id: r.id, sections: latest.current.sections }, null).then((ok) => ok && setSaved(new Date().toLocaleTimeString("en-GB")));
    }, 15000);
    return () => clearInterval(t);
  }, [r.editable, r.id]);
  const t = r.tracker;
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{ROUTE_INFO[r.route].label}</strong>
        <Badge tone={r.status === "SUBMITTED" ? "info" : r.status === "WITHDRAWN" ? "neutral" : "warn"}>{t.stage}</Badge>
      </div>
      <div className="rounded-md bg-[var(--surface-2,#f5f5f4)] p-2">
        <p>{t.plain}</p>
        <p className="text-[var(--ink-muted)]">
          Who is doing what: {t.who}.{t.next ? ` Next: ${t.next.label}${t.next.due ? ` by ${day(t.next.due)}` : ""}.` : ""}
        </p>
        {r.submittedAt && (
          <p className="text-[var(--ink-muted)]">
            {r.intake === "PAPER" ? `Paper request from ${r.requesterName ?? "the requester"}, received ${day(r.submittedAt)} and entered by the council.` : null}
            {r.intake === "PAPER" ? null : <>Sent {day(r.submittedAt)} {r.channel ? `(${CHANNEL_LABELS[r.channel as keyof typeof CHANNEL_LABELS] ?? r.channel})` : ""} to {r.recipient}
            {r.reference ? `, reference ${r.reference}` : ""}.</>} {r.acknowledgedAt ? `Acknowledged ${day(r.acknowledgedAt)}.` : "No acknowledgement recorded yet."}
          </p>
        )}
      </div>
      {t.prompts.map((p) => (
        <div key={p.kind} className="space-y-1 rounded-md border border-[var(--line)] p-2">
          <p>{p.text}</p>
          {p.message && <pre className="whitespace-pre-wrap rounded bg-white p-2 text-xs">{p.message}</pre>}
        </div>
      ))}
      {r.possibleDuplicatesJson && r.possibleDuplicatesJson.length > 0 && (
        <p className="text-[var(--ink-muted)]">Possible duplicate records in this council area: {r.possibleDuplicatesJson.map((x) => x.why.join(", ")).join("; ")}. Check before sending.</p>
      )}
      {r.editable && (
        <div className="space-y-2">
          {r.previousRequestId && <p className="text-[var(--ink-muted)]">An earlier request was refused. Start with what is new since then; the earlier request is linked in the pack.</p>}
          {d.directory && d.directory.length > 0 && r.route !== "R6" && (
            <label className="block">
              Which council? (sets where it goes and what it usually expects)
              <select className={field} value={r.laDirectoryId ?? ""} onChange={(e) => void act({ action: "save", id: r.id, laDirectoryId: e.target.value || null }, null)}>
                <option value="">Not chosen</option>
                {d.directory.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(r.sections ?? routeSections(r.route)).map((s) => (
            <label key={s.id} className="block">
              {s.text}
              {s.required ? " (needed)" : ""}
              <textarea
                className={field}
                rows={3}
                value={sections[s.id] ?? ""}
                onChange={(e) => {
                  dirty.current = true;
                  setSections({ ...sections, [s.id]: e.target.value });
                }}
                onBlur={() => {
                  if (!dirty.current) return;
                  dirty.current = false;
                  void act({ action: "save", id: r.id, sections }, null).then((ok) => ok && setSaved(new Date().toLocaleTimeString("en-GB")));
                }}
              />
            </label>
          ))}
          {saved && <p className="text-xs text-[var(--ink-muted)]">Saved at {saved}.</p>}
          {(r.route === "R4" || r.route === "R5") && <FamilyInformed r={r} act={act} />}
          {r.mine && d.invitable.length > 0 && <Invite r={r} people={d.invitable} act={act} />}
        </div>
      )}
      {r.readiness && <Readiness r={r} act={act} />}
      {r.school && r.editable && <SchoolGate r={r} act={act} />}
      {(r.editable || r.status !== "DRAFT") && (
        <p className="flex flex-wrap gap-3 text-xs">
          <span>Request pack:</span>
          <a className="underline" href={`/api/requests/${r.id}/pack?format=html`} target="_blank" rel="noopener">Print or PDF</a>
          <a className="underline" href={`/api/requests/${r.id}/pack?format=pdf`}>One PDF with all evidence</a>
          <a className="underline" href={`/api/requests/${r.id}/pack?format=docx`}>Word</a>
          <a className="underline" href={`/api/requests/${r.id}/pack?format=manifest`} target="_blank" rel="noopener">Manifest</a>
        </p>
      )}
      {r.editable && !(r.school && r.school.blockers.length) && <Submit r={r} mode={d.mode} act={act} />}
      {r.status === "SUBMITTED" && !r.acknowledgedAt && (r.mine || r.editable) && (
        <Button size="sm" variant="secondary" onClick={() => void act({ action: "acknowledge", id: r.id }, "Acknowledgement recorded (reported by you).")}>
          The council has acknowledged it
        </Button>
      )}
      {(r.letters.length > 0 || (canRecordLetters && (r.status === "SUBMITTED" || r.status === "DECIDED"))) && <Letters r={r} canRecord={canRecordLetters} onDone={onLetter} />}
      {r.status !== "WITHDRAWN" && r.mine && (
        <Button size="sm" variant="ghost" onClick={() => void act({ action: "withdraw", id: r.id }, "Request withdrawn. The record is kept.")}>
          Withdraw this request
        </Button>
      )}
    </Card>
  );
}

function FamilyInformed({ r, act }: { r: Req; act: (b: Record<string, unknown>, ok: string | null) => Promise<boolean> }) {
  const [informed, setInformed] = useState(r.familyInformed ?? false);
  const [at, setAt] = useState(r.familyInformedAt?.slice(0, 10) ?? "");
  const [view, setView] = useState(r.familyView ?? "NOT_ASKED");
  return (
    <fieldset className="space-y-1 rounded-md border border-[var(--line)] p-2">
      <legend className="font-medium">The family&apos;s view (the council is told only once they agree, unless the school has turned this off)</legend>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={informed} onChange={(e) => setInformed(e.target.checked)} /> The parent or young person has been told
      </label>
      <input type="date" className={field} value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date told" />
      <select className={field} value={view} onChange={(e) => setView(e.target.value)} aria-label="Their view">
        <option value="AGREES">They agree</option>
        <option value="DISAGREES">They do not agree</option>
        <option value="NOT_ASKED">Not yet asked</option>
      </select>
      <Button size="sm" variant="secondary" onClick={() => void act({ action: "save", id: r.id, familyInformed: informed, ...(at ? { familyInformedAt: at } : {}), familyView: view }, "Family's view saved.")}>
        Save
      </Button>
    </fieldset>
  );
}

function Invite({ r, people, act }: { r: Req; people: Person[]; act: (b: Record<string, unknown>, ok: string | null) => Promise<boolean> }) {
  const [who, setWho] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="rounded-md border border-[var(--line)] bg-white px-2 py-1" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Invite to help write">
        <option value="">Invite someone to help write it…</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <Button size="sm" variant="secondary" disabled={!who} onClick={() => void act({ action: "invite", id: r.id, userId: who }, "Invitation sent.")}>
        Invite
      </Button>
    </div>
  );
}

/**
 * 360 feedback (video 11): the school builds the request in school, asks everyone around the child for their
 * evidence, ticks the guide's pre-submission checks, and only then sends it to the council.
 */
function SchoolGate({ r, act }: { r: Req; act: (b: Record<string, unknown>, ok: string | null) => Promise<boolean> }) {
  const g = r.school!;
  return (
    <div className="space-y-2 rounded-md border border-[var(--line)] p-2">
      <p className="font-medium">Before this goes to the council</p>
      <p className="text-xs text-[var(--ink-muted)]">
        The council sees nothing until the evidence is collated and the parent agrees.{" "}
        {g.contributorsNotifiedAt ? `The family and staff working with the child were asked for their evidence on ${g.contributorsNotifiedAt.slice(0, 10)}.` : "No one has been asked for evidence yet."}
      </p>
      <Button size="sm" variant="secondary" onClick={() => void act({ action: "askEvidence", id: r.id }, "The family and staff working with the child have been emailed to ask for their evidence.")}>
        {g.contributorsNotifiedAt ? "Remind everyone to send evidence" : "Ask everyone for evidence"}
      </Button>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Pre-submission checks</legend>
        {g.checks.map((c) => (
          <label key={c.key} className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={c.done} onChange={(e) => void act({ action: "save", id: r.id, preSubmit: { [c.key]: e.target.checked } }, null)} /> {c.label}
          </label>
        ))}
      </fieldset>
      {g.blockers.length > 0 ? (
        <div className="text-sm">
          <p>Still to do before it can be sent:</p>
          <ul className="list-disc pl-5">
            {g.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm">Everything is in place. It can now be sent to the council.</p>
      )}
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { PRESENT: "Ready", MISSING: "Missing", HELD_ELSEWHERE: "Held elsewhere", NOT_APPLICABLE: "Not applicable" };

function Readiness({ r, act }: { r: Req; act: (b: Record<string, unknown>, ok: string | null) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const items = r.readiness ?? [];
  const missing = items.filter((i) => i.level === "EXPECTED" && i.status === "MISSING").length;
  return (
    <div className="space-y-1">
      <button type="button" className="text-left underline" onClick={() => setOpen(!open)}>
        Readiness check: {missing ? `${missing} usually expected item${missing === 1 ? "" : "s"} missing` : "everything usually expected is ready"}. This is advice only.
      </button>
      {open && (
        <table className="w-full text-xs">
          <thead>
            <tr>
              <th scope="col" className="text-left">Item</th>
              <th scope="col" className="text-left">Who</th>
              <th scope="col" className="text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.key}>
                <th scope="row" className="py-1 text-left font-normal">
                  {i.label}
                  {i.level === "IF_APPLICABLE" ? " (if it applies)" : ""}
                  {i.note ? <span className="block text-[var(--ink-muted)]">{i.note}</span> : null}
                </th>
                <td>{i.owner}</td>
                <td>
                  {r.editable && !(i.auto && i.status === "PRESENT") ? (
                    <select
                      className="rounded border border-[var(--line)] bg-white"
                      value={i.status}
                      onChange={(e) => void act({ action: "save", id: r.id, evidence: { [i.key]: { status: e.target.value } } }, null)}
                      aria-label={`Status of ${i.label}`}
                    >
                      {(i.auto ? ["MISSING", "HELD_ELSEWHERE", "NOT_APPLICABLE"] : ["MISSING", "PRESENT", "HELD_ELSEWHERE", "NOT_APPLICABLE"]).map((s) => (
                        <option key={s} value={s}>
                          {STATUS_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    STATUS_LABEL[i.status]
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Submit({ r, mode, act }: { r: Req; mode: string; act: (b: Record<string, unknown>, ok: string | null) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const native = mode === "NATIVE";
  const [channel, setChannel] = useState(native ? "ESEND" : "SECURE_EMAIL");
  const [recipient, setRecipient] = useState("");
  const [sentAt, setSentAt] = useState("");
  const [reference, setReference] = useState("");
  if (!open) return <Button size="sm" onClick={() => setOpen(true)}>{native ? "Send the request" : "Record that the request was sent"}</Button>;
  const external = channel !== "ESEND";
  return (
    <div className="space-y-2 rounded-md border border-[var(--line)] p-2">
      {native ? (
        <p>This sends the request pack (open it above to see exactly what is included) to {r.laName ?? "the council"} through eSEND. The council&apos;s 6 weeks start from today.</p>
      ) : (
        <p>{r.laName ?? "This council"} does not receive requests through eSEND. Send the request pack (Print or PDF, or Word, above) by the council&apos;s own route, then record it here so the dates can be tracked. Do not send it by ordinary unencrypted email.</p>
      )}
      {!native && r.secureEmail?.available && (
        <div className="rounded-md bg-[var(--surface-2,#f5f5f4)] p-2">
          <p>
            eSEND can send it for you: one PDF of the request and all its evidence, by secure email to {r.laName ?? r.secureEmail.laName}&apos;s published address <strong>{r.secureEmail.to}</strong>. The date, the message reference and a fingerprint of the file are kept as proof.
          </p>
          <Button size="sm" disabled={!confirm} onClick={() => void act({ action: "sendSecure", id: r.id, confirm: true }, "Sent by secure email. The council's 6 weeks start from today.")}>
            Send by secure email now
          </Button>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">Or send it yourself and record it below.</p>
        </div>
      )}
      {!native && (
        <>
          <select className={field} value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="How it was sent">
            {CHANNELS.filter((c) => c !== "ESEND").map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
          <input className={field} placeholder="Sent to (team name and address or email)" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
          <input className={field} type="date" value={sentAt} onChange={(e) => setSentAt(e.target.value)} aria-label="Date sent" />
          <input className={field} placeholder={channel === "POST" ? "Tracking reference (needed)" : "Reference or receipt number (if any)"} value={reference} onChange={(e) => setReference(e.target.value)} />
        </>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> I have checked the pack and who it goes to
      </label>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!confirm}
          onClick={() => void act({ action: "submit", id: r.id, confirm: true, ...(external ? { channel, recipient, reference, ...(sentAt ? { sentAt } : {}) } : {}) }, native ? "Request sent to the council." : "Sending recorded.")}
        >
          {native ? "Send now" : "Record it"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}

function ViewsForm({ pupilId }: { pupilId: string }) {
  const [kind, setKind] = useState<"PARENT" | "YOUNG_PERSON" | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      const r = await fetch(`/api/pupils/${pupilId}/views`);
      if (!r.ok) return;
      const j = await r.json();
      setKind(j.kind);
      const mine = j.views[0];
      if (mine) setAnswers(mine.answersJson);
    })();
  }, [pupilId]);
  if (!kind) return null;
  async function save() {
    const r = await fetch(`/api/pupils/${pupilId}/views`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers }) });
    setMsg(r.ok ? "Your views are saved. They are used for the request and later for the plan, so you only tell them once." : "Could not save. Please write at least one answer.");
  }
  return (
    <Card className="space-y-2 p-4 text-sm">
      <div className="flex items-center justify-between">
        <strong>{kind === "PARENT" ? "Your views as a parent or carer" : "Your views"}</strong>
        <Button size="sm" variant="secondary" onClick={() => setOpen(!open)}>{open ? "Close" : Object.keys(answers).length ? "Change" : "Give your views"}</Button>
      </div>
      {open &&
        VIEW_SECTIONS[kind].map((s) => (
          <label key={s.id} className="block">
            {s.text}
            <textarea className={field} rows={2} value={answers[s.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [s.id]: e.target.value })} />
          </label>
        ))}
      {open && <Button size="sm" onClick={() => void save()}>Save my views</Button>}
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}

function RequestConsent({ pupilId, isFamily }: { pupilId: string; isFamily: boolean }) {
  const [rows, setRows] = useState<{ purpose: string; label: string; granted: boolean | null; at: string | null }[]>([]);
  const [canChange, setCanChange] = useState(false);
  const [evidence, setEvidence] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/consent`);
    if (!r.ok) return;
    const j = await r.json();
    setRows(j.consents.filter((c: { purpose: string }) => c.purpose in REQUEST_CONSENT_PURPOSES));
    setCanChange(j.canChange);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function set(purpose: string, granted: boolean) {
    const body = isFamily ? { purpose, granted } : { purpose, granted, method: "PAPER", evidenceNote: evidence };
    const r = await fetch(`/api/pupils/${pupilId}/consent`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setMsg(r.ok ? "Saved. Earlier decisions are kept." : isFamily ? "Could not save." : "Write what paper evidence you hold (for example: signed form, scanned) first.");
    void load();
  }
  if (!rows.length) return null;
  return (
    <Card className="space-y-2 p-4 text-sm">
      <strong>Consent for the request</strong>
      {!isFamily && <input className={field} placeholder="Paper consent: evidence held (for example: signed form dated 1 Dec, scanned)" value={evidence} onChange={(e) => setEvidence(e.target.value)} />}
      <ul className="space-y-1">
        {rows.map((c) => (
          <li key={c.purpose} className="flex flex-wrap items-center justify-between gap-2">
            <span>{c.label}</span>
            <span className="flex items-center gap-2">
              <Badge tone={c.granted ? "ok" : c.granted === false ? "warn" : "neutral"}>{c.granted ? `Given ${day(c.at)}` : c.granted === false ? "Withdrawn" : "Not asked"}</Badge>
              {canChange && (
                <Button size="sm" variant="secondary" onClick={() => void set(c.purpose, !c.granted)}>
                  {c.granted ? "Withdraw" : isFamily ? "Give" : "Record paper consent"}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}

function Letters({ r, canRecord, onDone }: { r: Req; canRecord: boolean; onDone: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const kinds = Object.keys(LETTER_LABELS).filter((k) => (r.route === "R6" ? ["ACKNOWLEDGEMENT", "CONSIDERING", "REFERRAL_NOT_PROCEEDING", "OTHER"].includes(k) : k !== "REFERRAL_NOT_PROCEEDING")).filter((k) => r.status === "SUBMITTED" || k === "OTHER");
  async function save() {
    let res: Response;
    if (file) {
      const form = new FormData();
      form.set("requestId", r.id);
      form.set("kind", kind);
      if (date) form.set("letterDate", date);
      if (note) form.set("note", note);
      form.set("file", file);
      res = await fetch("/api/requests/letters", { method: "POST", body: form });
    } else res = await fetch("/api/requests/letters", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: r.id, kind, letterDate: date, note: note || undefined }) });
    const j = await res.json().catch(() => ({}));
    if (j.error === "DATE_REQUIRED") {
      if (j.suggestedDate) setDate(j.suggestedDate);
      onDone(j.suggestedDate ? `Check the date on the letter. We found ${j.suggestedDate} in the file name.` : "Give the date on the letter.");
      return;
    }
    if (res.ok) {
      setOpen(false);
      setKind("");
      setDate("");
      setNote("");
      setFile(null);
    }
    onDone(res.ok ? "Letter recorded." : j.error === "INVALID_DATE" ? "The letter date must be after the request was sent and not in the future." : `Could not record it (${j.error ?? res.status}).`);
  }
  return (
    <div className="space-y-1 rounded-md border border-[var(--line)] p-2">
      <p className="font-medium">Letters from the council</p>
      {r.letters.length === 0 && <p className="text-[var(--ink-muted)]">None recorded yet.</p>}
      <ul className="space-y-1">
        {r.letters.map((l) => (
          <li key={l.id}>
            {day(l.letterDate)}: {LETTER_LABELS[l.kind] ?? l.kind}
            {l.reportedByRequester ? " (reported by requester)" : ""}
            {l.note ? `. ${l.note}` : ""}
            {l.attachmentId && (
              <>
                {" "}
                <a className="underline" href={`/api/attachments/${l.attachmentId}`}>Open the letter</a>
              </>
            )}
          </li>
        ))}
      </ul>
      {canRecord && kinds.length > 0 && !open && (
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Add a letter from the council
        </Button>
      )}
      {open && (
        <div className="space-y-2">
          <select className={field} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What the letter says">
            <option value="">What does the letter say?</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {LETTER_LABELS[k]}
              </option>
            ))}
          </select>
          <input type="file" accept=".pdf,.docx,.jpg,.jpeg,.png" aria-label="The letter (optional)" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <label className="block">
            Date on the letter
            <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <input className={field} placeholder="Note (optional)" aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!kind || (!date && !file)} onClick={() => void save()}>
              Record
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** T7 (R7): council staff enter a request that came on paper. The clock runs from the day it arrived. */
function PaperRequest({ pupilId, onDone }: { pupilId: string; onDone: (m: string) => void }) {
  const [show, setShow] = useState(false);
  const [route, setRoute] = useState("R1");
  const [requesterName, setRequesterName] = useState("");
  const [receivedOn, setReceivedOn] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  if (!show) return <button className="text-sm underline" onClick={() => setShow(true)}>Record a request that came on paper</button>;
  async function save() {
    setErr("");
    const fd = new FormData();
    Object.entries({ pupilId, route, requesterName, receivedOn, note }).forEach(([k, v]) => fd.append(k, v));
    if (file) fd.append("file", file);
    const r = await fetch("/api/requests/paper", { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setErr(j.error === "PAPER_COPY_REQUIRED" ? "Attach the scan of the paper request." : j.error === "REQUEST_EXISTS" ? "There is already an open request for this child." : `Could not save (${j.error ?? r.status}).`);
    setShow(false);
    onDone("Paper request recorded. The 6-week decision date runs from the day it arrived.");
  }
  const field = "rounded-md border border-[var(--line)] px-2 py-1 text-sm";
  return (
    <div className="space-y-2 rounded-md border border-[var(--line)] p-3 text-sm">
      <p className="font-medium">Request received on paper</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Who made the request" className={field} value={route} onChange={(e) => setRoute(e.target.value)}>
          {(["R1", "R2", "R3", "R4", "R5", "R9"] as const).map((x) => <option key={x} value={x}>{ROUTE_INFO[x].label}</option>)}
        </select>
        <input aria-label="Requester's name" className={field} placeholder="Requester's name" value={requesterName} onChange={(e) => setRequesterName(e.target.value)} />
        <label className="flex items-center gap-1">Received on <input type="date" className={field} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} /></label>
      </div>
      <textarea aria-label="Summary" className={`${field} w-full`} rows={2} placeholder="Short summary (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <input aria-label="Scan of the paper request" type="file" accept=".pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      {err && <p className="text-rose-800">{err}</p>}
      <Button size="sm" disabled={!requesterName.trim() || !receivedOn || !file} onClick={() => void save()}>Record it</Button>
    </div>
  );
}
