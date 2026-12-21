"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui/primitives";

type Hold = { id: string; entityType: string; entityId: string | null; hiddenFromUserId: string; reason: string; createdAt: string };
type Share = { id: string; sharedWith: string; what: string; decision: string; reason: string; lawfulBasis: string; decidedAt: string };
type Data = {
  flags: Record<string, boolean> | null;
  flagLabels: Record<string, string>;
  holds: Hold[] | null;
  shares: Share[] | null;
  people: { id: string; name: string; role: string }[];
  lawfulBases: Record<string, string>;
};

const HOLD_LABELS: Record<string, string> = {
  CASE: "The whole record",
  observation: "One observation",
  report: "One report",
  delivery: "One session record",
  comment: "One comment",
  attachment: "One file",
  concern: "One concern",
};

const input = "rounded-md border border-[var(--line)] bg-white px-2 py-1";

/**
 * R3, R6 and R7: care and protection status, holding records back from a named person while a
 * safeguarding matter is open, and the record of what was shared, with whom and on what lawful basis.
 * Only the safeguarding lead, the SENCO and head (flags only), and cleared council staff see this panel.
 */
export function SafeguardingRecordsPanel({ pupilId }: { pupilId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [hold, setHold] = useState({ entityType: "CASE", entityId: "", hiddenFromUserId: "", reason: "" });
  const [share, setShare] = useState({ sharedWith: "", what: "", decision: "SHARED", reason: "", lawfulBasis: "" });

  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/safeguarding-admin`);
    setData(r.ok ? await r.json() : null);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return null;
  const post = async (body: object, ok: string) => {
    const r = await fetch(`/api/pupils/${pupilId}/safeguarding-admin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `Not saved (${d.error ?? r.status}).`);
    if (r.ok) await load();
    return r.ok;
  };
  const name = (id: string) => data.people.find((p) => p.id === id)?.name ?? "someone";

  return (
    <Card className="space-y-4 border-rose-200 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Safeguarding records</h2>
      <p className="text-xs text-[var(--ink-muted)]">Only the safeguarding lead and cleared staff see this. Nothing here is shown to the family or to staff who are not cleared.</p>

      {data.flags && (
        <section className="space-y-1">
          <h3 className="font-semibold">Care and protection status</h3>
          {Object.entries(data.flagLabels).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" checked={!!data.flags?.[k]} onChange={(e) => void post({ action: "flags", flags: { [k]: e.target.checked } }, "Status saved.")} />
              {label}
            </label>
          ))}
          <p className="text-xs text-[var(--ink-muted)]">When you mark a child as looked after or previously looked after, the Virtual School Head is told (if the council has given an address).</p>
        </section>
      )}

      {data.holds && (
        <section className="space-y-2">
          <h3 className="font-semibold">Held back from a named person</h3>
          {data.holds.length === 0 ? (
            <p className="text-[var(--ink-muted)]">Nothing is held back.</p>
          ) : (
            <ul className="space-y-1">
              {data.holds.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {HOLD_LABELS[h.entityType] ?? h.entityType}
                    {h.entityId ? ` (${h.entityId})` : ""} hidden from {name(h.hiddenFromUserId)}: {h.reason}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => void post({ action: "lift", holdId: h.id }, "Hold lifted.")}>
                    Lift
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select className={input} value={hold.entityType} onChange={(e) => setHold({ ...hold, entityType: e.target.value })} aria-label="What to hold back">
              {Object.entries(HOLD_LABELS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
            {hold.entityType !== "CASE" && <input className={input} placeholder="Record reference" value={hold.entityId} onChange={(e) => setHold({ ...hold, entityId: e.target.value })} aria-label="Record reference" />}
            <select className={input} value={hold.hiddenFromUserId} onChange={(e) => setHold({ ...hold, hiddenFromUserId: e.target.value })} aria-label="Hide from">
              <option value="">Hide from…</option>
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <input className={`${input} min-w-64`} placeholder="Reason (kept with the hold)" value={hold.reason} onChange={(e) => setHold({ ...hold, reason: e.target.value })} aria-label="Reason" />
            <Button
              size="sm"
              disabled={!hold.hiddenFromUserId || !hold.reason.trim() || (hold.entityType !== "CASE" && !hold.entityId.trim())}
              onClick={async () => {
                if (await post({ action: "hold", ...hold }, "Held back. They will not be told.")) setHold({ entityType: "CASE", entityId: "", hiddenFromUserId: "", reason: "" });
              }}
            >
              Hold back
            </Button>
          </div>
        </section>
      )}

      {data.shares && (
        <section className="space-y-2">
          <h3 className="font-semibold">Information sharing decisions</h3>
          {data.shares.length === 0 ? (
            <p className="text-[var(--ink-muted)]">No sharing decisions recorded.</p>
          ) : (
            <ul className="space-y-1">
              {data.shares.map((s) => (
                <li key={s.id}>
                  {new Date(s.decidedAt).toLocaleDateString("en-GB")}: {s.decision === "SHARED" ? "Shared" : "Not shared"} with {s.sharedWith}. {s.what}. Basis: {data.lawfulBases[s.lawfulBasis] ?? s.lawfulBasis}. Reason: {s.reason}
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={input} placeholder="Shared with (agency or role)" value={share.sharedWith} onChange={(e) => setShare({ ...share, sharedWith: e.target.value })} aria-label="Shared with" />
            <input className={input} placeholder="What was shared" value={share.what} onChange={(e) => setShare({ ...share, what: e.target.value })} aria-label="What was shared" />
            <select className={input} value={share.decision} onChange={(e) => setShare({ ...share, decision: e.target.value })} aria-label="Decision">
              <option value="SHARED">Shared</option>
              <option value="NOT_SHARED">Decided not to share</option>
            </select>
            <select className={input} value={share.lawfulBasis} onChange={(e) => setShare({ ...share, lawfulBasis: e.target.value })} aria-label="Lawful basis">
              <option value="">Lawful basis…</option>
              {Object.entries(data.lawfulBases).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
            <input className={`${input} sm:col-span-2`} placeholder="Reason for the decision" value={share.reason} onChange={(e) => setShare({ ...share, reason: e.target.value })} aria-label="Reason" />
          </div>
          <Button
            size="sm"
            disabled={!share.sharedWith.trim() || !share.what.trim() || !share.reason.trim() || !share.lawfulBasis}
            onClick={async () => {
              if (await post({ action: "share", ...share }, "Decision recorded.")) setShare({ sharedWith: "", what: "", decision: "SHARED", reason: "", lawfulBasis: "" });
            }}
          >
            Record decision
          </Button>
        </section>
      )}
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}
