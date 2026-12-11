"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { PFA_LABELS, PFA_TAGS, STEP_STATUSES } from "@/lib/outcome-progress-labels";

type Step = { id: string; wording: string; targetDate: string | null; status: string; agreedWithFamily: boolean; agreedWithChild: boolean };
type Rating = { id: string; at: string; rating: number; label: string; stepId: string | null; status: string };
type View = { id: string; at: string; body: string; method: string; helpedBy: string | null };
type Outcome = { id: string; itemRef: string; wording: string; pfaTags: string[]; ratings: Rating[]; steps: Step[]; childViews: View[] };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const STATUS_LABEL: Record<string, string> = { NOT_STARTED: "Not started", IN_PROGRESS: "Working on it", ACHIEVED: "Achieved", DROPPED: "Stopped" };
const day = (s: string) => new Date(s).toLocaleDateString("en-GB");

/** N10 to N13: small steps, progress over time, the child's own view and preparing-for-adulthood areas. */
export function OutcomeProgressPanel({ pupilId }: { pupilId: string }) {
  const [data, setData] = useState<{ outcomes: Outcome[]; pfaDue: boolean; untagged: number; canEdit: boolean } | null>(null);
  const [draft, setDraft] = useState<Record<string, { wording: string; targetDate: string; agreedWithFamily: boolean; agreedWithChild: boolean }>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/pupils/${pupilId}/progress`);
    if (res.ok) setData(await res.json());
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function send(url: string, method: string, body: unknown) {
    setMsg(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setMsg(String(d.error ?? "That did not save").replace(/_/g, " ").toLowerCase());
      return false;
    }
    void load();
    return true;
  }

  if (!data || !data.outcomes.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Progress towards outcomes</h2>
      {data.pfaDue && data.untagged > 0 && (
        <Card className="border-amber-200 bg-amber-50 p-3 text-sm">
          From Year 9 every review must look at preparing for adulthood (SEND Code of Practice, chapter 8). {data.untagged} outcome
          {data.untagged === 1 ? " is" : "s are"} not yet linked to an adulthood area.
        </Card>
      )}
      {msg && <p className="text-sm text-[var(--ink-muted)]">{msg}</p>}
      {data.outcomes.map((o) => {
        const d = draft[o.id] ?? { wording: "", targetDate: "", agreedWithFamily: false, agreedWithChild: false };
        return (
          <Card key={o.id} className="space-y-2 p-4 text-sm">
            <p>
              <span className="font-semibold">{o.itemRef}</span> {o.wording}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {(data.pfaDue || o.pfaTags.length > 0) &&
                PFA_TAGS.map((t) =>
                  data.canEdit ? (
                    <label key={t} className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={o.pfaTags.includes(t)}
                        onChange={(e) => void send(`/api/outcomes/${o.id}`, "PATCH", { pfaTags: e.target.checked ? [...o.pfaTags, t] : o.pfaTags.filter((x) => x !== t) })}
                      />
                      {PFA_LABELS[t]}
                    </label>
                  ) : o.pfaTags.includes(t) ? (
                    <Badge key={t} tone="info">
                      {PFA_LABELS[t]}
                    </Badge>
                  ) : null,
                )}
            </div>

            <div>
              <h3 className="font-medium">Small steps</h3>
              {!o.steps.length && <p className="text-[var(--ink-muted)]">No steps agreed yet.</p>}
              <ul className="space-y-1">
                {o.steps.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2">
                    <span>{s.wording}</span>
                    {s.targetDate && <span className="text-xs text-[var(--ink-muted)]">by {day(s.targetDate)}</span>}
                    {data.canEdit ? (
                      <select className={field} value={s.status} onChange={(e) => void send(`/api/outcomes/${o.id}/steps`, "POST", { stepId: s.id, status: e.target.value })}>
                        {STEP_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {STATUS_LABEL[st]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Badge tone={s.status === "ACHIEVED" ? "ok" : "info"}>{STATUS_LABEL[s.status] ?? s.status}</Badge>
                    )}
                    {s.agreedWithChild && <span className="text-xs text-[var(--ink-muted)]">agreed with the child</span>}
                    {s.agreedWithFamily && <span className="text-xs text-[var(--ink-muted)]">agreed with the family</span>}
                  </li>
                ))}
              </ul>
              {data.canEdit && o.steps.length < 20 && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input className={`${field} min-w-64 flex-1`} placeholder="A small step towards this outcome" value={d.wording} onChange={(e) => setDraft({ ...draft, [o.id]: { ...d, wording: e.target.value } })} />
                  <input type="date" className={field} value={d.targetDate} onChange={(e) => setDraft({ ...draft, [o.id]: { ...d, targetDate: e.target.value } })} />
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={d.agreedWithChild} onChange={(e) => setDraft({ ...draft, [o.id]: { ...d, agreedWithChild: e.target.checked } })} /> Agreed with the child
                  </label>
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={d.agreedWithFamily} onChange={(e) => setDraft({ ...draft, [o.id]: { ...d, agreedWithFamily: e.target.checked } })} /> Agreed with the family
                  </label>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!d.wording.trim()}
                    onClick={async () => {
                      if (await send(`/api/outcomes/${o.id}/steps`, "POST", { ...d, targetDate: d.targetDate || undefined })) setDraft({ ...draft, [o.id]: { wording: "", targetDate: "", agreedWithFamily: false, agreedWithChild: false } });
                    }}
                  >
                    Add step
                  </Button>
                </div>
              )}
            </div>

            <div>
              <h3 className="font-medium">Progress over time</h3>
              {!o.ratings.length ? (
                <p className="text-[var(--ink-muted)]">No ratings yet.</p>
              ) : (
                <ol className="flex flex-wrap gap-2">
                  {o.ratings.map((r) => (
                    <li key={r.id} className="rounded-md border border-[var(--line)] px-2 py-1 text-xs">
                      {day(r.at)}: {r.label}
                      {r.status === "SUBMITTED" ? " (awaiting approval)" : ""}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div>
              <h3 className="font-medium">What the child thinks</h3>
              {!o.childViews.length ? (
                <p className="text-[var(--ink-muted)]">Nothing recorded against this outcome yet. Views can be linked when they are added.</p>
              ) : (
                <ul className="space-y-1">
                  {o.childViews.map((v) => (
                    <li key={v.id}>
                      &ldquo;{v.body}&rdquo; <span className="text-xs text-[var(--ink-muted)]">{day(v.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        );
      })}
    </section>
  );
}
