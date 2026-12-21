"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/primitives";

type Data = {
  notifyChannel: string;
  language: string;
  quietFromHour: number | null;
  quietToHour: number | null;
  channels: Record<string, { label: string; available: boolean }>;
  languages: Record<string, string>;
};
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const hours = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** S2 and S6: how and in what language eSEND contacts you, and quiet hours. */
export function ContactPreferences() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    void fetch("/api/notifications/delivery").then(async (r) => r.ok && setD(await r.json()));
  }, []);
  if (!d) return null;
  const save = async (patch: object) => {
    const r = await fetch("/api/notifications/delivery", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    if (r.ok) {
      setD({ ...d, ...(await r.json()) });
      setMsg("Saved.");
    } else setMsg("Not saved.");
  };
  const quiet = d.quietFromHour != null && d.quietToHour != null;
  return (
    <Card className="space-y-3 p-4 text-sm">
      <label className="flex flex-wrap items-center gap-2">
        How we contact you
        <select className={field} value={d.notifyChannel} onChange={(e) => void save({ notifyChannel: e.target.value })}>
          {Object.entries(d.channels).map(([k, c]) => (
            <option key={k} value={k} disabled={!c.available}>
              {c.label}
              {c.available ? "" : " (not available yet)"}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-wrap items-center gap-2">
        Your language
        <select className={field} value={d.language} onChange={(e) => void save({ language: e.target.value })}>
          {Object.entries(d.languages).map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
      </label>
      {d.language !== "en" && <p className="text-xs text-[var(--ink-muted)]">eSEND is in English for now. The school can see your choice and will arrange a translated letter or an interpreter for meetings.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={quiet} onChange={(e) => void save(e.target.checked ? { quietFromHour: 20, quietToHour: 7 } : { quietFromHour: null, quietToHour: null })} />
          Quiet hours: hold routine emails between
        </label>
        <select className={field} disabled={!quiet} value={d.quietFromHour ?? 20} onChange={(e) => void save({ quietFromHour: Number(e.target.value), quietToHour: d.quietToHour ?? 7 })} aria-label="Quiet from">
          {hours.map((h) => <option key={h} value={h}>{hh(h)}</option>)}
        </select>
        and
        <select className={field} disabled={!quiet} value={d.quietToHour ?? 7} onChange={(e) => void save({ quietFromHour: d.quietFromHour ?? 20, quietToHour: Number(e.target.value) })} aria-label="Quiet until">
          {hours.map((h) => <option key={h} value={h}>{hh(h)}</option>)}
        </select>
      </div>
      <p className="text-xs text-[var(--ink-muted)]">Safeguarding messages, statutory notices and anything you asked for (like a password reset) are always sent straight away.</p>
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}
