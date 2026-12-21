"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Row = { organisation: string; role: string; why: string; until?: string | null; linkId?: string; consentBased?: boolean };
type View = { id: string; at: string; role: string; organisation: string };
type Req = { id: string; body: string; status: string; decisionNote: string | null; decidedAt: string | null; createdAt: string };
type Data = { whoCanSee: Row[]; accessLog: View[]; requests: Req[]; canDecide: boolean; isFamily: boolean };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const when = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Q5, Q6, Q8: who can see this record, who has looked at it, and asking for a change. */
export function PrivacyPanel({ pupilId }: { pupilId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [query, setQuery] = useState<View | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/privacy`);
    if (r.ok) setD(await r.json());
  }, [pupilId]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function send(body: Record<string, unknown>, ok: string) {
    const r = await fetch(`/api/pupils/${pupilId}/privacy`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `That did not work (${String(j.error ?? r.status).replace(/_/g, " ").toLowerCase()}).`);
    if (r.ok) {
      setText("");
      setQuery(null);
    }
    void load();
  }

  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Who can see this record</h2>
        <Button size="sm" variant="ghost" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"}
        </Button>
      </div>
      {open && d && (
        <>
          <ul className="space-y-1">
            {d.whoCanSee.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--line)] p-2">
                <span>
                  <strong>{r.organisation}</strong> · {r.role}
                  <span className="block text-xs text-[var(--ink-muted)]">
                    {r.why}
                    {r.until ? ` · until ${new Date(r.until).toLocaleDateString("en-GB")}` : ""}
                  </span>
                </span>
                {d.isFamily && r.consentBased && r.linkId && (
                  <Button size="sm" variant="secondary" onClick={() => confirm("Stop this service seeing the record? Their access ends straight away. Records already made are kept.") && void send({ action: "withdrawConsent", linkId: r.linkId, reason: "Withdrawn by the family" }, "Consent withdrawn. Their access has ended.")}>
                    Withdraw consent
                  </Button>
                )}
              </li>
            ))}
          </ul>

          {d.isFamily && (
            <div className="space-y-2">
              <p className="text-[var(--ink-muted)]">You can ask for a change to who can see the record. The school or council will decide and tell you why.</p>
              <textarea className={`${field} w-full`} rows={2} placeholder={query ? "What would you like to know about this view?" : "Who should or should not see it, and why"} value={text} onChange={(e) => setText(e.target.value)} />
              {query && <p className="text-xs">About the view on {when(query.at)} by {query.role}, {query.organisation}.</p>}
              <Button size="sm" disabled={!text.trim()} onClick={() => void send(query ? { action: "query", entryId: query.id, body: text } : { action: "request", body: text }, "Sent. You will be told the answer here.")}>
                {query ? "Send query" : "Ask for a change"}
              </Button>
            </div>
          )}

          {d.accessLog.length > 0 && (
            <details>
              <summary className="cursor-pointer font-medium">Who has looked at the record (last 12 months)</summary>
              <ul className="mt-2 max-h-64 space-y-1 overflow-auto">
                {d.accessLog.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {when(v.at)} · {v.role}, {v.organisation}
                    </span>
                    {d.isFamily && (
                      <button className="text-xs underline" onClick={() => setQuery(v)}>
                        Ask about this
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {d.requests.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-medium">Requests about access</h3>
              {d.requests.map((r) => (
                <div key={r.id} className="rounded-md border border-[var(--line)] p-2">
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                    <Badge tone={r.status === "OPEN" ? "warn" : r.status === "AGREED" ? "ok" : "neutral"}>{r.status === "OPEN" ? "Waiting" : r.status === "AGREED" ? "Agreed" : "Not agreed"}</Badge>
                    {when(r.createdAt)}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{r.body}</p>
                  {r.decisionNote && <p className="mt-1 text-[var(--ink-muted)]">Answer: {r.decisionNote}</p>}
                  {d.canDecide && r.status === "OPEN" && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input className={`${field} min-w-64 flex-1`} placeholder="Your answer and reasons (the family sees this)" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                      <Button size="sm" disabled={!notes[r.id]?.trim()} onClick={() => void send({ action: "decide", requestId: r.id, agreed: true, note: notes[r.id] }, "Recorded.")}>
                        Agree
                      </Button>
                      <Button size="sm" variant="secondary" disabled={!notes[r.id]?.trim()} onClick={() => void send({ action: "decide", requestId: r.id, agreed: false, note: notes[r.id] }, "Recorded.")}>
                        Do not agree
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
        </>
      )}
    </Card>
  );
}
