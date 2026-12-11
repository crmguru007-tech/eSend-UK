"use client";

import { WhyDue } from "@/components/ui/WhyDue";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Req = { id: string; reason: string; status: string; requesterRole: string; decisionNote: string | null; createdAt: string };
type Data = { phaseTransfer: { label: string; deadline: string; ifMovingSchool?: boolean } | null; requests: Req[]; canRequest: boolean; canDecide: boolean };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** O9 phase transfer deadline and O10 early review requests. */
export function EarlyReviewPanel({ pupilId }: { pupilId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [reason, setReason] = useState("");
  const [dec, setDec] = useState<Record<string, { note: string; date: string }>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/early-review`);
    if (r.ok) setD(await r.json());
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function post(body: Record<string, unknown>, ok: string) {
    const r = await fetch(`/api/pupils/${pupilId}/early-review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `Not done: ${String(j.error ?? r.status).replace(/_/g, " ").toLowerCase()}.`);
    void load();
    return r.ok;
  }
  if (!d || (!d.phaseTransfer && !d.canRequest && !d.requests.length)) return null;
  return (
    <Card className="space-y-3 p-4 text-sm">
      {d.phaseTransfer && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
          <strong>Phase transfer this year: {d.phaseTransfer.label}.</strong> The plan must be reviewed and amended to name the next school or college by {day(d.phaseTransfer.deadline)}
          {d.phaseTransfer.ifMovingSchool ? " (if the child is changing school)" : ""}.<WhyDue rule="PHASE_TRANSFER" />
        </div>
      )}
      <h2 className="font-semibold">Early review</h2>
      <p className="text-[var(--ink-muted)]">If needs have changed, anyone working with the child or the family can ask for a review before the annual one. The council decides and gives reasons.</p>
      {d.requests.map((r) => (
        <div key={r.id} className="rounded-md border border-[var(--line)] p-2">
          <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
            <Badge tone={r.status === "OPEN" ? "warn" : r.status === "AGREED" ? "ok" : "neutral"}>{r.status === "OPEN" ? "Waiting for a decision" : r.status === "AGREED" ? "Agreed" : "Not agreed"}</Badge>
            {day(r.createdAt)}
          </div>
          <p className="mt-1 whitespace-pre-wrap">{r.reason}</p>
          {r.decisionNote && <p className="text-[var(--ink-muted)]">Decision: {r.decisionNote}</p>}
          {d.canDecide && r.status === "OPEN" && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input className={`${field} min-w-64 flex-1`} placeholder="Reasons for the decision" value={dec[r.id]?.note ?? ""} onChange={(e) => setDec({ ...dec, [r.id]: { note: e.target.value, date: dec[r.id]?.date ?? "" } })} />
              <input type="datetime-local" className={field} aria-label="Meeting date if agreed" value={dec[r.id]?.date ?? ""} onChange={(e) => setDec({ ...dec, [r.id]: { note: dec[r.id]?.note ?? "", date: e.target.value } })} />
              <Button size="sm" disabled={!dec[r.id]?.note || !dec[r.id]?.date} onClick={() => void post({ action: "decide", requestId: r.id, agreed: true, note: dec[r.id].note, meetingDate: new Date(dec[r.id].date).toISOString() }, "Agreed. The review is set up.")}>
                Agree and set the meeting
              </Button>
              <Button size="sm" variant="secondary" disabled={!dec[r.id]?.note} onClick={() => void post({ action: "decide", requestId: r.id, agreed: false, note: dec[r.id].note }, "Recorded.")}>
                Do not agree
              </Button>
            </div>
          )}
        </div>
      ))}
      {d.canRequest && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${field} min-w-64 flex-1`} placeholder="What has changed, and why it cannot wait" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" variant="secondary" disabled={!reason.trim()} onClick={async () => (await post({ action: "request", reason }, "Sent to the council and the school.")) && setReason("")}>
            Ask for an early review
          </Button>
        </div>
      )}
      {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
