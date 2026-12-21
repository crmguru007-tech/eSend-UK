"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui/primitives";

type Spec = Record<string, { label: string; min: number; max: number; default: number; group: string }>;

export function SettingsForm({ schools }: { schools: { id: string; name: string }[] }) {
  const [tenantId, setTenantId] = useState(schools[0]?.id ?? "");
  const [spec, setSpec] = useState<Spec>({});
  const [values, setValues] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [changesKey, setChangesKey] = useState(0);
  const q = schools.length ? `?tenantId=${tenantId}` : "";
  const load = useCallback(async () => {
    const res = await fetch(`/api/settings${q}`);
    if (!res.ok) return;
    const d = await res.json();
    setSpec(d.spec);
    setValues(d.values);
  }, [q]);
  useEffect(() => {
    void load();
  }, [load]);

  const groups = [...new Set(Object.values(spec).map((s) => s.group))];
  return (
    <div className="space-y-4">
      {schools.length > 0 && (
        <select className="rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          {schools.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {groups.map((g) => (
        <Card key={g} className="space-y-2 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">{g}</h2>
          {Object.entries(spec)
            .filter(([, s]) => s.group === g)
            .map(([k, s]) => (
              <label key={k} className="flex items-center justify-between gap-3">
                <span>
                  {s.label} <span className="text-xs text-[var(--ink-muted)]">(default {s.default})</span>
                </span>
                <input
                  type="number"
                  min={s.min}
                  max={s.max}
                  className="w-24 rounded-md border border-[var(--line)] bg-white px-2 py-1"
                  value={values[k] ?? s.default}
                  onChange={(e) => setValues({ ...values, [k]: Number(e.target.value) })}
                />
              </label>
            ))}
        </Card>
      ))}
      <label className="block text-sm">
        Why are the timescales changing? (needed for any concern or annual review timescale; a council admin signs it off before it takes effect)
        <textarea data-no-draft className="mt-1 w-full rounded-md border border-[var(--line)] bg-white px-2 py-1" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Button
        onClick={async () => {
          const res = await fetch(`/api/settings${q}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...values, ...(reason.trim() ? { reason } : {}) }) });
          const d = await res.json().catch(() => ({}));
          setMsg(res.ok ? (d.proposal ? "Saved. The timescale changes are waiting for sign-off by a council admin." : "Saved.") : (d.errors ?? [d.error]).join(". "));
          if (res.ok) {
            setReason("");
            setChangesKey((k) => k + 1);
            void load();
          }
        }}
      >
        Save settings
      </Button>
      {msg && <p className="text-sm text-[var(--ink-muted)]">{msg}</p>}
      <TimescaleChanges key={changesKey} onDecided={() => void load()} />
    </div>
  );
}

type Change = { id: string; school: string; valuesJson: Record<string, number>; beforeJson: Record<string, number>; reason: string; status: string; proposedAt: string; decisionNote: string | null; canDecide: boolean; canWithdraw: boolean };

/** S3: timescale changes waiting for sign-off, and the ones decided. */
function TimescaleChanges({ onDecided }: { onDecided: () => void }) {
  const [rows, setRows] = useState<Change[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/settings/changes");
    if (r.ok) setRows((await r.json()).changes);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(id: string, action: string) {
    const r = await fetch("/api/settings/changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, note: notes[id] ?? "" }) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Done." : d.error === "REAUTH_REQUIRED" ? "Please confirm your password again first." : d.error === "NOTE_REQUIRED" ? "Add a note saying why." : (d.errors ?? [d.error]).join(". "));
    void load();
    onDecided();
  }
  if (!rows.length) return null;
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Timescale changes</h2>
      {msg && <p role="status">{msg}</p>}
      <ul className="space-y-3">
        {rows.map((c) => (
          <li key={c.id} className="space-y-1 border-t border-[var(--line)] pt-2">
            <p>
              <strong>{c.school}</strong>, {new Date(c.proposedAt).toLocaleDateString("en-GB")}: {c.status.toLowerCase()}
            </p>
            <p>{Object.entries(c.valuesJson).map(([k, v]) => `${k}: ${c.beforeJson[k]} to ${v}`).join("; ")}</p>
            <p className="text-[var(--ink-muted)]">Why: {c.reason}{c.decisionNote ? `. Decision note: ${c.decisionNote}` : ""}</p>
            {(c.canDecide || c.canWithdraw) && (
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="Note" className="rounded-md border border-[var(--line)] px-2 py-1" placeholder="Note (needed to decide)" value={notes[c.id] ?? ""} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} />
                {c.canDecide && <Button size="sm" onClick={() => void act(c.id, "approve")}>Sign off</Button>}
                {c.canDecide && <Button size="sm" variant="secondary" onClick={() => void act(c.id, "reject")}>Reject</Button>}
                {c.canWithdraw && <Button size="sm" variant="ghost" onClick={() => void act(c.id, "withdraw")}>Withdraw</Button>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
