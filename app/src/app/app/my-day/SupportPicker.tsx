"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Opt = { id: string; pupilId: string; pupilName: string; provisionRef: string; startsAt: string; plannedWith: string | null; mine: boolean; supportedBy: string[] };
type Data = { sessions: Opt[]; colleagues: { id: string; name: string; role: string }[]; covering: string[] };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const time = (d: string) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * 360 feedback (video 1): pick the pupils you are supporting today, several at once, including a colleague's
 * pupils when you are covering for them. Picked sessions join your list below, and the pupil's timetable
 * shows that you supported them.
 */
export function SupportPicker({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [cover, setCover] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/my-day/support");
    setData(r.ok ? await r.json() : null);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return null;
  async function post(body: object, ok: string) {
    const r = await fetch("/api/my-day/support", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `That did not work (${String(d.error ?? r.status).replace(/_/g, " ").toLowerCase()}).`);
    if (r.ok) {
      await load();
      onChange();
    }
    return r.ok;
  }
  const open = data.sessions.filter((s) => !s.mine);
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div>
        <h2 className="font-display text-lg font-semibold">Who are you supporting today?</h2>
        <p className="text-xs text-[var(--ink-muted)]">Tick every pupil you are supporting in a session. You can pick more than one, and pick again later in the day.</p>
      </div>
      {open.length ? (
        <ul className="space-y-1">
          {open.map((s) => (
            <li key={s.id}>
              <label className="flex flex-wrap items-center gap-2">
                <input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} />
                <span className="font-medium">{s.pupilName}</span>
                <span className="text-[var(--ink-muted)]">
                  {time(s.startsAt)} · {s.provisionRef}
                  {s.plannedWith ? ` · planned with ${s.plannedWith}` : ""}
                </span>
                {s.supportedBy.length > 0 && <Badge tone="info">supported by {s.supportedBy.join(", ")}</Badge>}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[var(--ink-muted)]">No other sessions today for the pupils you work with.</p>
      )}
      <Button
        size="sm"
        disabled={!chosen.length}
        onClick={async () => {
          if (await post({ sessionIds: chosen }, `Added ${chosen.length} session(s) to your day.`)) setChosen([]);
        }}
      >
        I am supporting {chosen.length ? `these ${chosen.length}` : "the ticked pupils"}
      </Button>
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
        <span>Covering for an absent colleague today?</span>
        <select className={field} value={cover} onChange={(e) => setCover(e.target.value)} aria-label="Colleague you are covering for">
          <option value="">Choose a colleague…</option>
          {data.colleagues.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {data.covering.includes(c.id) ? " (covering)" : ""}
            </option>
          ))}
        </select>
        <Button size="sm" variant="secondary" disabled={!cover} onClick={async () => { if (await post({ coverFor: cover }, "Cover started for today. The SENCo has been told.")) setCover(""); }}>
          Start cover for today
        </Button>
      </div>
      {msg && <p role="status" className="text-xs">{msg}</p>}
    </Card>
  );
}
