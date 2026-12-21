"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { MISSING_LABELS } from "@/lib/section-f-check";

type Item = { id: string; itemRef: string; wording: string; missing: (keyof typeof MISSING_LABELS)[]; vague: string[]; ok: boolean; section?: string; clarification?: string | null };

/** N2: advisory Section F specificity check (SEND Code of Practice 2015, paragraph 9.69). */
export function SpecificityPanel({ pupilId }: { pupilId: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [canRecommend, setCanRecommend] = useState(false);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/pupils/${pupilId}/specificity`);
    if (!res.ok) return setItems([]);
    const d = await res.json();
    setItems(d.items);
    setCanRecommend(d.canRecommend);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function recommend(i: Item) {
    const gaps = [...i.missing.map((m) => `it does not say ${MISSING_LABELS[m]}`), ...i.vague.map((v) => `it uses vague wording ("${v}")`)];
    const body = i.clarification ?? `Section ${i.section ?? "F"} item ${i.itemRef} may not be specific enough to be delivered and checked: ${gaps.join("; ")}. Please clarify who provides it, how often and for how long (SEND Code of Practice 2015, paragraph 9.69).`;
    const res = await fetch("/api/concerns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pupilId, type: "PLAN_CHANGE_RECOMMENDATION", body, targetType: "ProvisionItem", targetId: i.id }),
    });
    if (res.ok) {
      setSent({ ...sent, [i.id]: true });
      setMsg("Sent to the council as a request to clarify the plan. You can follow it under Concerns and requests.");
    } else setMsg("That did not send. Please try again.");
  }

  if (!items || !items.length) return null;
  const flagged = items.filter((i) => !i.ok);
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-semibold">Is the plan clear enough to deliver? (Sections F and H)</h2>
      <p className="text-[var(--ink-muted)]">
        An automatic check of the wording. The school (Section F) and the social care provider (Section H) must each know exactly what to deliver. Each item should
        say who provides it, how often and for how long, without wording that can be read in different ways: unclear wording is a common cause of disputes and
        tribunal appeals. Flagged items can be sent to the council asking it to clarify. Nothing on the plan is changed here.
      </p>
      {!flagged.length && <p>All {items.length} items name who, how often and how long.</p>}
      <ul className="space-y-2">
        {flagged.map((i) => (
          <li key={i.id} className="rounded-md border border-[var(--line)] p-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{i.itemRef}</span>
              <Badge tone="info">{i.section === "H" ? "Social care (H)" : "Education (F)"}</Badge>
              {i.missing.map((m) => (
                <Badge key={m} tone="warn">
                  Missing: {MISSING_LABELS[m]}
                </Badge>
              ))}
              {i.vague.map((v) => (
                <Badge key={v} tone="warn">
                  Vague: &ldquo;{v}&rdquo;
                </Badge>
              ))}
            </div>
            <p className="mt-1 text-[var(--ink-muted)]">{i.wording}</p>
            {canRecommend && (
              <Button size="sm" variant="secondary" className="mt-1" disabled={sent[i.id]} onClick={() => void recommend(i)}>
                {sent[i.id] ? "Sent to the council" : "Ask the council to clarify this"}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
