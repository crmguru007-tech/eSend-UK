"use client";

import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Data = {
  date: string;
  plan: { versionNumber: number; status: string } | null;
  provision: { itemRef: string; section: string; wording: string }[];
  outcomes: { itemRef: string; wording: string }[];
  entries: { id: string; at: string; type: string; author: string | null; summary: string; changedSince: boolean }[];
};

/** W10 (part): see the record as it stood on a date, for a complaint, mediation or Tribunal. */
export function AsAtPanel({ pupilId }: { pupilId: string }) {
  const [date, setDate] = useState("");
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">The record on a date</h2>
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" className="rounded-md border border-[var(--line)] bg-white px-2 py-1" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
        <Button
          size="sm"
          disabled={!date}
          onClick={async () => {
            const r = await fetch(`/api/pupils/${pupilId}/as-at?date=${date}`);
            if (r.ok) {
              setD(await r.json());
              setErr(null);
            } else setErr("Could not load that date.");
          }}
        >
          Show
        </Button>
      </div>
      {err && <p role="status">{err}</p>}
      {d && (
        <div className="space-y-2">
          <p>
            On {new Date(d.date).toLocaleDateString("en-GB")}: {d.plan ? `plan version ${d.plan.versionNumber} was in force` : "no plan was in force"}.
          </p>
          {d.provision.length > 0 && (
            <details>
              <summary>Provision ({d.provision.length})</summary>
              {d.provision.map((p) => <p key={p.itemRef}><strong>{p.itemRef}</strong> {p.wording}</p>)}
            </details>
          )}
          {d.outcomes.length > 0 && (
            <details>
              <summary>Outcomes ({d.outcomes.length})</summary>
              {d.outcomes.map((o) => <p key={o.itemRef}><strong>{o.itemRef}</strong> {o.wording}</p>)}
            </details>
          )}
          <details>
            <summary>Entries made by then ({d.entries.length})</summary>
            <ul className="space-y-1">
              {d.entries.map((e) => (
                <li key={e.id}>
                  {new Date(e.at).toLocaleDateString("en-GB")} · {e.type} · {e.author ?? ""}: {e.summary} {e.changedSince && <Badge tone="warn">changed since</Badge>}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </Card>
  );
}
