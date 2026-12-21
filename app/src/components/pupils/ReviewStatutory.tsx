"use client";

import { WhyDue } from "@/components/ui/WhyDue";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@/components/ui/primitives";

type Inv = { id: string; category: string; categoryLabel: string; name: string; requestedByFamily: boolean; sentAt: string | null; lateReason: string | null; earlyNoticeSentAt: string | null };
type Row = { itemRef: string; wording: string; now: string; nowEvidence: string | null; last: string; lastEvidence: string | null };
type Data = {
  invitations: Inv[];
  missing: string[];
  comparison: { lastReviewDate: string | null; rows: Row[] } | null;
  letter: string | null;
  meeting: { date: string | null; location: string | null; link: string | null };
  actions: { id: string; title: string; dueDate: string; status: string }[];
  canManage: boolean;
  canAddAsFamily: boolean;
};
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const LABELS: Record<string, string> = { PARENT: "Parent or carer", YOUNG_PERSON: "The young person", SETTING: "The school", LA_SEN: "Council SEN officer", HEALTH: "Health professional", SOCIAL_CARE: "Social care officer" };

/** O2, O3, O11, O12: invitations, the meeting, the outcome comparison and actions agreed at the meeting. */
export function ReviewStatutory({ packId, staff }: { packId: string; staff: { id: string; name: string }[] }) {
  const [d, setD] = useState<Data | null>(null);
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState({ category: "ADVISER", name: "", email: "" });
  const [late, setLate] = useState("");
  const [meet, setMeet] = useState({ location: "", link: "" });
  const [act, setAct] = useState({ title: "", ownerUserId: "", dueDate: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/reviews/${packId}/statutory`);
    if (r.ok) {
      const j = await r.json();
      setD(j);
      setMeet({ location: j.meeting.location ?? "", link: j.meeting.link ?? "" });
    }
  }, [packId]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);
  async function post(body: Record<string, unknown>, ok: string) {
    const r = await fetch(`/api/reviews/${packId}/statutory`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setMsg(j.missing ? `Add these first: ${j.missing.map((m: string) => LABELS[m] ?? m).join(", ")}.` : `Not done: ${String(j.error ?? r.status).replace(/_/g, " ").toLowerCase()}.`);
    else setMsg(ok);
    void load();
    return r.ok;
  }
  return (
    <div className="rounded-md border border-[var(--line)] p-3">
      <button className="font-medium underline" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} invitations, meeting details and actions
      </button>
      {open && d && (
        <div className="mt-3 space-y-4">
          <div className="space-y-2">
            <h4 className="font-medium">Who is invited</h4>
            {d.missing.length > 0 && d.canManage && (
              <p className="text-amber-800">The regulations say these must be invited: {d.missing.map((m) => LABELS[m] ?? m).join(", ")}.</p>
            )}
            <ul className="space-y-1">
              {d.invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {i.name} <span className="text-xs text-[var(--ink-muted)]">({i.categoryLabel})</span>
                  </span>
                  {i.requestedByFamily && <Badge tone="info">asked for by the family</Badge>}
                  {i.sentAt ? <Badge tone="ok">invited {day(i.sentAt)}</Badge> : <Badge tone="neutral">not sent yet</Badge>}
                  {i.earlyNoticeSentAt && <span className="text-xs text-[var(--ink-muted)]">told early on {day(i.earlyNoticeSentAt)}</span>}
                  {i.lateReason && <span className="text-xs text-amber-800">late: {i.lateReason}</span>}
                </li>
              ))}
              {!d.invitations.length && <li className="text-[var(--ink-muted)]">Nobody yet.</li>}
            </ul>
            {d.canManage && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => void post({ action: "prefill" }, "Added the people the regulations require, from the child's record. Check and complete the names.")}>
                  Add required invitees
                </Button>
              </div>
            )}
            {(d.canManage || d.canAddAsFamily) && (
              <div className="flex flex-wrap items-center gap-2">
                {d.canManage && (
                  <select className={field} value={add.category} onChange={(e) => setAdd({ ...add, category: e.target.value })} aria-label="Who they are">
                    {Object.entries({ ...LABELS, ADVISER: "Other adviser" }).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                )}
                <input className={field} placeholder={d.canAddAsFamily ? "Someone you would like there" : "Name and role"} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
                <input className={field} placeholder="Email (optional)" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} />
                <Button size="sm" variant="secondary" disabled={!add.name.trim()} onClick={async () => (await post({ action: "add", ...add }, "Added.")) && setAdd({ category: "ADVISER", name: "", email: "" })}>
                  Add
                </Button>
              </div>
            )}
            {d.canManage && d.invitations.some((i) => !i.sentAt) && (
              <div className="flex flex-wrap items-center gap-2">
                <WhyDue rule="REVIEW_INVITES" />
                <input className={`${field} min-w-64 flex-1`} placeholder="Reason, only if the meeting is less than 2 weeks away" value={late} onChange={(e) => setLate(e.target.value)} />
                <Button size="sm" onClick={() => void post({ action: "send", lateReason: late || undefined }, "Invitations sent.")}>
                  Send invitations
                </Button>
              </div>
            )}
            {d.letter && (
              <details>
                <summary className="cursor-pointer text-xs underline">Invitation wording</summary>
                <p className="mt-1 whitespace-pre-wrap text-xs">{d.letter}</p>
              </details>
            )}
          </div>

          <div className="space-y-2">
            <h4 className="font-medium">Meeting</h4>
            {d.canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <input className={field} placeholder="Room or place" value={meet.location} onChange={(e) => setMeet({ ...meet, location: e.target.value })} />
                <input className={`${field} min-w-64`} placeholder="Online meeting link (https://...)" value={meet.link} onChange={(e) => setMeet({ ...meet, link: e.target.value })} />
                <Button size="sm" variant="secondary" onClick={() => void post({ action: "meeting", ...meet }, "Saved.")}>
                  Save
                </Button>
              </div>
            ) : (
              <p>
                {d.meeting.location}
                {d.meeting.link && (
                  <>
                    {" "}
                    <a className="underline" href={d.meeting.link} target="_blank" rel="noopener noreferrer">
                      Join online
                    </a>
                  </>
                )}
              </p>
            )}
            {d.meeting.date && (
              <a className="text-xs underline" href={`/api/reviews/${packId}/statutory?format=ics`}>
                Add to calendar (the title says only &ldquo;Review meeting&rdquo;)
              </a>
            )}
          </div>

          {d.comparison && d.comparison.rows.length > 0 && (
            <div className="space-y-1">
              <h4 className="font-medium">Outcomes: this review beside the last{d.comparison.lastReviewDate ? ` (${day(d.comparison.lastReviewDate)})` : ""}</h4>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    <th scope="col">Outcome</th>
                    <th scope="col">Last review</th>
                    <th scope="col">Now</th>
                  </tr>
                </thead>
                <tbody>
                  {d.comparison.rows.map((r) => (
                    <tr key={r.itemRef} className="border-t border-[var(--line)] align-top">
                      <th scope="row" className="py-1 font-normal">
                        {r.itemRef} {r.wording}
                      </th>
                      <td>
                        {r.last}
                        {r.lastEvidence && <span className="block text-[var(--ink-muted)]">Evidence: {r.lastEvidence}</span>}
                      </td>
                      <td>
                        {r.now}
                        {r.nowEvidence && <span className="block text-[var(--ink-muted)]">Evidence: {r.nowEvidence}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(d.canManage || d.actions.length > 0) && (
            <div className="space-y-2">
              <h4 className="font-medium">Actions agreed at the meeting</h4>
              <ul>
                {d.actions.map((a) => (
                  <li key={a.id}>
                    {a.title} · due {day(a.dueDate)} · {a.status.toLowerCase()}
                  </li>
                ))}
              </ul>
              {d.canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  <input className={`${field} min-w-64 flex-1`} placeholder="Action" value={act.title} onChange={(e) => setAct({ ...act, title: e.target.value })} />
                  <select className={field} value={act.ownerUserId} onChange={(e) => setAct({ ...act, ownerUserId: e.target.value })} aria-label="Owner">
                    <option value="">Owner</option>
                    {staff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input type="date" className={field} value={act.dueDate} onChange={(e) => setAct({ ...act, dueDate: e.target.value })} aria-label="Due date" />
                  <Button size="sm" variant="secondary" disabled={!act.title || !act.ownerUserId || !act.dueDate} onClick={async () => (await post({ action: "addAction", ...act }, "Action added.")) && setAct({ title: "", ownerUserId: "", dueDate: "" })}>
                    Add action
                  </Button>
                </div>
              )}
            </div>
          )}
          {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
        </div>
      )}
    </div>
  );
}
