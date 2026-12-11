"use client";

import { useState } from "react";
import { dueRule } from "@/lib/due-rules";

/** S5: a small "Why this date?" beside a due date, showing the rule and its source. */
export function WhyDue({ rule }: { rule: string }) {
  const [open, setOpen] = useState(false);
  const r = dueRule(rule);
  if (!r) return null;
  return (
    <span className="inline">
      {" "}
      <button type="button" className="text-xs underline text-[var(--ink-muted)]" aria-expanded={open} onClick={() => setOpen(!open)}>
        Why this date?
      </button>
      {open && (
        <span role="note" className="mt-1 block rounded-md border border-[var(--line)] bg-white p-2 text-xs">
          {r.rule} Source:{" "}
          <a className="underline" href={r.url} target="_blank" rel="noreferrer">
            {r.source}
          </a>
          .{r.familyMinimum ? " This is a minimum: it is never shortened." : ""}
        </span>
      )}
    </span>
  );
}
