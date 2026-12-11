"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Ex = { id: string; date: string; type: string; label: string | null };
const TYPES: [string, string][] = [
  ["INSET", "INSET day"],
  ["BANK_HOLIDAY", "Bank holiday"],
  ["SCHOOL_CLOSURE", "School closure"],
  ["TRIP", "Trip"],
  ["EXAMS", "Exams"],
  ["OTHER", "Other"],
  ["TERM_HOLIDAY", "School holiday (council term dates)"],
  ["LA_CLOSURE", "Council closed (not a working day)"],
];
const LA_TYPES = ["BANK_HOLIDAY", "TERM_HOLIDAY", "LA_CLOSURE"];
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

export function CalendarExceptions() {
  const [list, setList] = useState<Ex[]>([]);
  const [fromLa, setFromLa] = useState<Ex[]>([]);
  const [isLa, setIsLa] = useState(false);
  const [own, setOwn] = useState<{ value: boolean; can: boolean }>({ value: false, can: false });
  const [form, setForm] = useState({ date: "", type: "INSET", label: "" });
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/calendar/exceptions");
    if (!res.ok) return;
    const d = await res.json();
    setList(d.exceptions);
    setFromLa(d.fromLa ?? []);
    setIsLa(Boolean(d.la));
    setOwn({ value: Boolean(d.ownTermDates), can: Boolean(d.canSetOwnTermDates) });
    if (d.la) setForm((f) => (LA_TYPES.includes(f.type) ? f : { ...f, type: "TERM_HOLIDAY" }));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    setMsg(null);
    const res = await fetch("/api/calendar/exceptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, label: form.label || undefined }),
    });
    if (!res.ok) return setMsg("Could not save. Check the date.");
    const { cancelledSessions } = await res.json();
    setMsg(`Saved. ${cancelledSessions} unlogged session(s) on that day marked cancelled.`);
    setForm({ ...form, label: "" });
    void load();
  }

  async function remove(id: string) {
    const res = await fetch(`/api/calendar/exceptions?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      const { restoredSessions } = await res.json();
      setMsg(`Removed. ${restoredSessions} session(s) are expected again.`);
      void load();
    }
  }

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4 text-sm">
        <label className="flex flex-col gap-1">
          Date
          <input type="date" className={field} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          Type
          <select className={field} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {TYPES.filter(([v]) => !isLa || LA_TYPES.includes(v)).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1">
          Note (optional)
          <input className={field} maxLength={200} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </label>
        <Button disabled={!form.date} onClick={add}>
          Add
        </Button>
      </Card>
      {msg && <p className="text-sm text-[var(--ink-muted)]">{msg}</p>}
      <ul className="space-y-2">
        {list.map((e) => (
          <li key={e.id}>
            <Card className="flex items-center justify-between gap-3 p-3 text-sm">
              <span>
                {new Date(e.date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}{" "}
                <Badge tone="info">{TYPES.find(([v]) => v === e.type)?.[1] ?? e.type}</Badge> {e.label}
              </span>
              <Button variant="ghost" onClick={() => remove(e.id)}>
                Remove
              </Button>
            </Card>
          </li>
        ))}
        {!list.length && <Card className="p-3 text-sm text-[var(--ink-muted)]">No exceptions recorded this school year.</Card>}
      </ul>
      {isLa && (
        <p className="text-xs text-[var(--ink-muted)]">
          England and Wales bank holidays are already counted. Add one-off bank holidays, your term dates and days the council is closed. Schools that set their own term dates can opt out of your term holidays.
        </p>
      )}
      {own.can && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={own.value}
            onChange={async (e) => {
              const r = await fetch("/api/calendar/exceptions", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ownTermDates: e.target.checked }) });
              if (r.ok) void load();
            }}
          />
          We set our own term dates (the council&apos;s school holidays do not apply to us)
        </label>
      )}
      {fromLa.length > 0 && (
        <Card className="space-y-1 p-3 text-sm">
          <h2 className="font-semibold">Set by the council</h2>
          {fromLa.map((e) => (
            <p key={e.id}>
              {new Date(e.date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })} <Badge tone="info">{TYPES.find(([v]) => v === e.type)?.[1] ?? e.type}</Badge> {e.label}
            </p>
          ))}
        </Card>
      )}
    </div>
  );
}
