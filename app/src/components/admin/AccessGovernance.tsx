"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "never");
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const errText = async (r: Response) => String((await r.json().catch(() => ({}))).error ?? r.status).replace(/_/g, " ").toLowerCase();

type ReviewItem = { kind: "assignment" | "caseLink"; id: string; person: string; role: string; pupil: string; lastConfirmed: string | null; due: boolean };

/** Q9: confirm or remove each person's access. */
export function AccessReview() {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [remove, setRemove] = useState<Set<string>>(new Set());
  const [onlyDue, setOnlyDue] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/access-review");
    if (r.ok) setItems((await r.json()).items);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const shown = items.filter((i) => !onlyDue || i.due);
  async function save() {
    const r = await post("/api/access-review", { items: shown.map((i) => ({ kind: i.kind, id: i.id, keep: !remove.has(i.id) })) });
    if (!r.ok) return setMsg(`Not saved: ${await errText(r)}`);
    const d = await r.json();
    setMsg(`Recorded: ${d.kept} confirmed, ${d.removed} removed.`);
    setRemove(new Set());
    void load();
  }
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {items.filter((i) => i.due).length} due for review · {items.length} in total
        </h2>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} /> Show only what is due
        </label>
      </div>
      {!shown.length && <p className="text-[var(--ink-muted)]">Nothing to review.</p>}
      {shown.length > 0 && (
        <table className="w-full text-left">
          <thead>
            <tr className="text-xs text-[var(--ink-muted)]">
              <th scope="col">Person</th>
              <th scope="col">Pupil</th>
              <th scope="col">Last confirmed</th>
              <th scope="col">Remove</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id} className="border-t border-[var(--line)]">
                <td className="py-1">
                  {i.person} <span className="text-xs text-[var(--ink-muted)]">({i.role}{i.kind === "caseLink" ? ", case link" : ""})</span>
                </td>
                <td>{i.pupil}</td>
                <td>{i.due ? <Badge tone="warn">{day(i.lastConfirmed)}</Badge> : day(i.lastConfirmed)}</td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Remove ${i.person}'s access to ${i.pupil}`}
                    checked={remove.has(i.id)}
                    onChange={(e) => {
                      const n = new Set(remove);
                      if (e.target.checked) n.add(i.id);
                      else n.delete(i.id);
                      setRemove(n);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {shown.length > 0 && (
        <Button size="sm" onClick={() => void save()}>
          Confirm the rest and remove {remove.size} ticked
        </Button>
      )}
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}

type Grant = { id: string; pupilId: string; kind: string; reason: string; requestedAt: string; startsAt: string | null; endsAt: string | null; endedAt: string | null; reviewDueAt: string | null; reviewedAt: string | null; reviewNote: string | null; userId: string };

/** Q12: emergency (LA) and support access, with approval and review. */
export function BreakGlassPanel({ canOpen = false, canDecide = false }: { canOpen?: boolean; canDecide?: boolean }) {
  const [grants, setGrants] = useState<Grant[]>([]);
  const [f, setF] = useState({ upn: "", dateOfBirth: "", reason: "" });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/break-glass");
    if (r.ok) setGrants((await r.json()).grants);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(body: unknown, ok: string) {
    const r = await post("/api/break-glass", body);
    if (!r.ok) return setMsg(`Not done: ${await errText(r)}`);
    const d = await r.json();
    setMsg(d.pupilId ? `${ok} Open the record at /app/pupils/${d.pupilId}` : ok);
    void load();
  }
  const now = Date.now();
  return (
    <Card className="space-y-3 p-4 text-sm">
      <h2 className="font-semibold">Emergency and support access</h2>
      {canOpen && (
        <div className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3">
          <p>
            For an urgent safeguarding need only, when you cannot reach the child&apos;s school. Access is read only, lasts 24 hours, the school&apos;s data protection officer is told at once, and it must be reviewed within 2 working days. In an emergency call 999 first.
          </p>
          <div className="flex flex-wrap gap-2">
            <input className={field} placeholder="UPN" value={f.upn} onChange={(e) => setF({ ...f, upn: e.target.value })} />
            <input className={field} type="date" aria-label="Date of birth" value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} />
          </div>
          <textarea className={`${field} w-full`} rows={2} placeholder="Why this cannot wait (at least 20 characters)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <Button size="sm" variant="danger" disabled={!f.upn || !f.dateOfBirth || f.reason.trim().length < 20} onClick={() => void act({ action: "open", ...f }, "Emergency access opened for 24 hours.")}>
            Open emergency access
          </Button>
        </div>
      )}
      {!grants.length && <p className="text-[var(--ink-muted)]">No emergency or support access has been used.</p>}
      <ul className="space-y-2">
        {grants.map((g) => {
          const live = g.startsAt && g.endsAt && !g.endedAt && new Date(g.endsAt).getTime() > now;
          return (
            <li key={g.id} className="rounded-md border border-[var(--line)] p-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                <Badge tone={g.kind === "SAFEGUARDING" ? "danger" : "info"}>{g.kind === "SAFEGUARDING" ? "Emergency" : "Support"}</Badge>
                {live ? <Badge tone="warn">open until {when(g.endsAt)}</Badge> : !g.startsAt && !g.endedAt ? <Badge tone="warn">waiting for approval</Badge> : <Badge tone="neutral">closed</Badge>}
                requested {when(g.requestedAt)}
                {g.reviewedAt ? <Badge tone="ok">reviewed</Badge> : g.reviewDueAt ? <span>· review due {day(g.reviewDueAt)}</span> : null}
              </div>
              <p className="mt-1">{g.reason}</p>
              {g.reviewNote && <p className="text-[var(--ink-muted)]">Review: {g.reviewNote}</p>}
              {canDecide && g.kind === "SUPPORT" && !g.startsAt && !g.endedAt && (
                <div className="mt-1 flex gap-2">
                  <Button size="sm" onClick={() => void act({ action: "decide", id: g.id, approve: true }, "Approved for 4 hours.")}>
                    Approve for 4 hours
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void act({ action: "decide", id: g.id, approve: false }, "Refused.")}>
                    Refuse
                  </Button>
                </div>
              )}
              {!g.reviewedAt && (g.startsAt || g.kind === "SAFEGUARDING") && (
                <div className="mt-1 flex flex-wrap gap-2">
                  <input className={`${field} min-w-64 flex-1`} placeholder="Review: was it justified, and what was looked at?" value={notes[g.id] ?? ""} onChange={(e) => setNotes({ ...notes, [g.id]: e.target.value })} />
                  <Button size="sm" variant="secondary" disabled={!notes[g.id]?.trim()} onClick={() => void act({ action: "review", id: g.id, note: notes[g.id] }, "Review recorded.")}>
                    Record review
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
