"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type View = { text: string | null; restricted: boolean; masked: boolean; canEdit: boolean; canRestrict: boolean };

/** Q3: home address, shown as "Restricted address" to people without access to restricted locations. */
export function AddressPanel({ pupilId }: { pupilId: string }) {
  const [v, setV] = useState<View | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [restricted, setRestricted] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/address`);
    if (r.ok) setV(await r.json());
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!v || (!v.text && !v.canEdit)) return null;

  async function save() {
    setMsg(null);
    const body: Record<string, unknown> = { address: text };
    if (v!.canRestrict) body.restricted = restricted;
    const r = await fetch(`/api/pupils/${pupilId}/address`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Address saved." : `Could not save (${d.error ?? r.status}).`);
    if (r.ok) setEditing(false);
    void load();
  }

  return (
    <Card className="space-y-2 p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <strong>Home address</strong>
        {v.restricted && <Badge tone="warn">Restricted location</Badge>}
      </div>
      {!editing && <p className={v.masked ? "italic text-[var(--ink-muted)]" : "whitespace-pre-line"}>{v.text ?? "Not recorded"}</p>}
      {v.restricted && !v.masked && !editing && <p className="text-xs text-[var(--ink-muted)]">Only the safeguarding lead, SENCo and headteacher can see this address. It is left out of transfers unless included on purpose.</p>}
      {editing ? (
        <div className="space-y-2">
          <textarea className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          {v.canRestrict && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={restricted} onChange={(e) => setRestricted(e.target.checked)} /> Restricted location (for example a refuge): hide it from everyone except the safeguarding lead, SENCo and headteacher
            </label>
          )}
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void save()}>Save address</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        v.canEdit && (
          <Button size="sm" variant="secondary" onClick={() => { setText(v.masked ? "" : v.text ?? ""); setRestricted(v.restricted); setEditing(true); }}>
            {v.text ? "Change address" : "Add address"}
          </Button>
        )
      )}
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
