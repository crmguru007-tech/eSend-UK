"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Entry = { id: string; body: string; method: string; helpedBy: string | null; pupilAgrees: boolean | null; approvalStatus: string; createdAt: string };
const METHODS: [string, string][] = [
  ["SPOKEN", "Said it"],
  ["WRITTEN", "Wrote it"],
  ["SYMBOLS", "Used symbols or pictures"],
  ["DRAWING", "Drew it"],
  ["SIGNED", "Signed it"],
  ["OTHER", "Another way"],
];
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

/** H3: the pupil's own views, with how they were given and who helped. */
export function PupilVoicePanel({ pupilId, canAdd, isPupil, outcomes = [] }: { pupilId: string; canAdd: boolean; isPupil: boolean; outcomes?: { id: string; itemRef: string }[] }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ body: "", method: "SPOKEN", helpedBy: "", pupilAgrees: true, outcomeId: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/pupil-voice?pupilId=${pupilId}`);
    if (res.ok) setEntries((await res.json()).entries);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    const res = await fetch("/api/pupil-voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pupilId, ...f, outcomeId: f.outcomeId || undefined }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(String(d.error ?? res.status).replace(/_/g, " ").toLowerCase());
    setF({ body: "", method: "SPOKEN", helpedBy: "", pupilAgrees: true, outcomeId: "" });
    setOpen(false);
    setMsg(d.entry.approvalStatus === "APPROVED" ? "Saved." : "Saved. It will be shared once the SENCo approves it.");
    void load();
  }

  if (!canAdd && !entries.length) return null;
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-semibold">{isPupil ? "What I think" : "Pupil's views"}</h2>
        {canAdd && !open && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            Add views
          </Button>
        )}
      </div>
      {open && (
        <Card className="space-y-2 p-3 text-sm">
          <textarea className={`${field} w-full`} rows={4} placeholder={isPupil ? "What is going well? What is hard? What would help?" : "Their words, as close as possible to how they said them"} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
          <select className={field} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
            {METHODS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          {outcomes.length > 0 && (
            <select className={field} value={f.outcomeId} onChange={(e) => setF({ ...f, outcomeId: e.target.value })}>
              <option value="">{isPupil ? "About everything" : "Not about one outcome"}</option>
              {outcomes.map((o) => (
                <option key={o.id} value={o.id}>
                  {isPupil ? `About my goal ${o.itemRef}` : `About outcome ${o.itemRef}`}
                </option>
              ))}
            </select>
          )}
          {!isPupil && (
            <>
              <input className={`${field} w-full`} placeholder="Who helped, and how (e.g. 'TA wrote down what they said')" value={f.helpedBy} onChange={(e) => setF({ ...f, helpedBy: e.target.value })} />
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={f.pupilAgrees} onChange={(e) => setF({ ...f, pupilAgrees: e.target.checked })} /> The pupil agreed this is what they meant
              </label>
            </>
          )}
          <Button size="sm" disabled={!f.body.trim() || (!isPupil && !f.helpedBy.trim())} onClick={() => void save()}>
            Save
          </Button>
        </Card>
      )}
      {msg && <p className="text-sm text-[var(--ink-muted)]">{msg}</p>}
      <ul className="space-y-2">
        {entries.map((e) => (
          <li key={e.id}>
            <Card className="space-y-1 p-3 text-sm">
              <p className="whitespace-pre-wrap">&ldquo;{e.body}&rdquo;</p>
              <p className="text-xs text-[var(--ink-muted)]">
                {METHODS.find(([v]) => v === e.method)?.[1] ?? e.method} · {e.helpedBy ?? "no help recorded"}
                {e.pupilAgrees === false && " · pupil did not confirm"} · {new Date(e.createdAt).toLocaleDateString("en-GB")}
              </p>
              {e.approvalStatus !== "APPROVED" && <Badge tone="warn">{e.approvalStatus.toLowerCase()}</Badge>}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
