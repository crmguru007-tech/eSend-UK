"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@/components/ui/primitives";

type Row = { id: string; body: string; decision: string; notifiedAt: string | null; reference: string | null; reason: string | null; recordedAt: string };
type Data = { provider: boolean; checklist: string[]; bodies: Record<string, string>; contacts: Record<string, string | null>; notifications: Row[] };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-xs";

/**
 * 360 feedback (video 10): who outside the school (or care provider) was told about this concern. Only the DSL
 * or headteacher (or the provider's Registered Care Manager) sees and fills this in; nothing is sent by eSEND.
 */
export function SafeguardingNotifications({ concernId }: { concernId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<{ body: string; decision: string; notifiedAt: string; reference: string; reason: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/concerns/${concernId}/notifications`);
    setData(r.ok ? await r.json() : null);
  }, [concernId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return null;
  const latest = (body: string) => [...data.notifications].reverse().find((n) => n.body === body);
  const others = [...new Set(data.notifications.map((n) => n.body))].filter((b) => !data.checklist.includes(b));
  const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB") : "");
  return (
    <div className="mt-2 space-y-2 rounded-md border border-rose-200 bg-rose-50/40 p-2 text-xs">
      <p className="font-semibold">Who outside {data.provider ? "the provider" : "the school"} has been told</p>
      <p className="text-[var(--ink-muted)]">
        Only you decide this. eSEND does not send the concern anywhere. Record each body you notify with the date and reference, or why you decided not to.
      </p>
      <ul className="space-y-1">
        {[...data.checklist, ...others].map((b) => {
          const n = latest(b);
          return (
            <li key={b} className="flex flex-wrap items-center gap-2">
              <span className="min-w-56">{data.bodies[b] ?? b}</span>
              {n ? (
                n.decision === "NOTIFIED" ? (
                  <Badge tone="ok">told {day(n.notifiedAt)}{n.reference ? `, ref ${n.reference}` : ""}</Badge>
                ) : (
                  <Badge tone="warn">not told: {n.reason}</Badge>
                )
              ) : (
                <Badge tone="info">no decision yet</Badge>
              )}
              {data.contacts[b] && <span className="text-[var(--ink-muted)]">{data.contacts[b]}</span>}
              <button className="underline" onClick={() => setForm({ body: b, decision: "NOTIFIED", notifiedAt: new Date().toISOString().slice(0, 10), reference: "", reason: "" })}>
                Record
              </button>
            </li>
          );
        })}
      </ul>
      {!form && (
        <button className="underline" onClick={() => setForm({ body: "OTHER", decision: "NOTIFIED", notifiedAt: new Date().toISOString().slice(0, 10), reference: "", reason: "" })}>
          Record another body
        </button>
      )}
      {form && (
        <div className="flex flex-wrap items-end gap-2">
          <select className={field} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} aria-label="Body">
            {Object.entries(data.bodies).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <select className={field} value={form.decision} onChange={(e) => setForm({ ...form, decision: e.target.value })} aria-label="Decision">
            <option value="NOTIFIED">Notified</option>
            <option value="NOT_NOTIFIED">Decided not to notify</option>
          </select>
          {form.decision === "NOTIFIED" ? (
            <>
              <input type="date" className={field} value={form.notifiedAt} onChange={(e) => setForm({ ...form, notifiedAt: e.target.value })} aria-label="Date notified" />
              <input className={field} placeholder="Reference number" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} aria-label="Reference number" />
            </>
          ) : (
            <input className={`${field} min-w-64`} placeholder="Reason for not notifying" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} aria-label="Reason" />
          )}
          <Button
            size="sm"
            disabled={form.decision === "NOT_NOTIFIED" && !form.reason.trim()}
            onClick={async () => {
              const r = await fetch(`/api/concerns/${concernId}/notifications`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
              const d = await r.json().catch(() => ({}));
              setMsg(r.ok ? "Recorded." : `Not saved (${d.error ?? r.status}).`);
              if (r.ok) {
                setForm(null);
                void load();
              }
            }}
          >
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setForm(null)}>
            Cancel
          </Button>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
