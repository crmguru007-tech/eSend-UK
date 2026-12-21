"use client";

import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/primitives";
import { COUNCIL_MODES, COUNCIL_MODE_LABELS, type CouncilMode } from "@/lib/council/modes";

/** X5: platform administrators choose how each LA works with eSEND. */
export function CouncilModes() {
  const [las, setLas] = useState<{ id: string; name: string; mode: CouncilMode }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/council-mode");
    if (r.ok) setLas((await r.json()).las);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function set(laId: string, mode: string) {
    const r = await fetch("/api/admin/council-mode", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ laId, mode }) });
    setMsg(r.ok ? "Saved." : "Could not save.");
    void load();
  }
  if (!las.length) return null;
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">How each local authority works with eSEND</h2>
      <p className="text-[var(--ink-muted)]">This decides which council screens LA staff see. Schools and families can send request packs whatever is chosen.</p>
      <ul className="space-y-1">
        {las.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>{l.name}</span>
            <select className="rounded-md border border-[var(--line)] bg-white px-2 py-1" value={l.mode} onChange={(e) => void set(l.id, e.target.value)} aria-label={`Mode for ${l.name}`}>
              {COUNCIL_MODES.map((m) => (
                <option key={m} value={m}>
                  {COUNCIL_MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
