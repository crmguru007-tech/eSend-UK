"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Person = { id: string; name: string; role: string; grant: { id: string; reason: string; endsAt: string | null } | null };

/** L38: outside professionals see only what they are involved in, unless the SENCo or head grants the whole record. */
export function FullRecordGrants({ pupilId }: { pupilId: string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [form, setForm] = useState<Record<string, { reason: string; endsAt: string }>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/full-record`);
    if (r.ok) setPeople((await r.json()).people);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!people || people.length === 0) return null;
  const post = async (body: object, ok: string) => {
    const r = await fetch(`/api/pupils/${pupilId}/full-record`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setMsg(r.ok ? ok : "Not saved.");
    if (r.ok) await load();
  };
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Outside professionals</h2>
      <p className="text-[var(--ink-muted)]">They see only what they are involved in: the provision they deliver, the outcomes, their advice and their own entries. Give someone the whole record only when they need it, with a reason.</p>
      {people.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-2">
          <span>{p.name} ({p.role.toLowerCase().replace(/_/g, " ")})</span>
          {p.grant ? (
            <>
              <Badge tone="info">whole record{p.grant.endsAt ? ` until ${new Date(p.grant.endsAt).toLocaleDateString("en-GB")}` : ""}</Badge>
              <Button size="sm" variant="ghost" onClick={() => void post({ action: "end", grantId: p.grant!.id }, "Back to what they are involved in.")}>End</Button>
            </>
          ) : (
            <>
              <input className="rounded-md border border-[var(--line)] bg-white px-2 py-1" placeholder="Why they need the whole record" value={form[p.id]?.reason ?? ""} onChange={(e) => setForm({ ...form, [p.id]: { reason: e.target.value, endsAt: form[p.id]?.endsAt ?? "" } })} aria-label={`Reason for ${p.name}`} />
              <input type="date" className="rounded-md border border-[var(--line)] bg-white px-2 py-1" value={form[p.id]?.endsAt ?? ""} onChange={(e) => setForm({ ...form, [p.id]: { reason: form[p.id]?.reason ?? "", endsAt: e.target.value } })} aria-label={`Until (optional) for ${p.name}`} />
              <Button size="sm" variant="secondary" disabled={!form[p.id]?.reason?.trim()} onClick={() => void post({ action: "grant", userId: p.id, reason: form[p.id].reason, endsAt: form[p.id].endsAt ? `${form[p.id].endsAt}T23:59:00` : undefined }, "Whole record granted.")}>
                Give whole record
              </Button>
            </>
          )}
        </div>
      ))}
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}
