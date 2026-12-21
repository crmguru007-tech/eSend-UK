"use client";

import { useEffect, useState } from "react";
import { Badge, Card } from "@/components/ui/primitives";

type Data = {
  notifications: { id: string; to: string; toRole: string; title: string; at: string; readAt: string | null }[];
  familyEmails: { id: string; to: string; kind: string; status: string; at: string; sentAt: string | null; heldUntil: string | null }[];
  familyNeeds: { name: string; language: string; needsLanguageSupport: boolean; channel: string }[];
};
const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const KIND: Record<string, string> = { alert: "Alert", reviewRequest: "Review request", reviewReminder: "Review reminder", invite: "Account invitation", reset: "Password reset", weeklyDigest: "Weekly digest", secureCode: "One-time code", secureLink: "Secure link" };

/** S2: what was sent to whom about this child, and whether it was read or delivered. */
export function CommunicationsLog({ pupilId }: { pupilId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open && !d) void fetch(`/api/pupils/${pupilId}/communications`).then(async (r) => r.ok && setD(await r.json()));
  }, [open, d, pupilId]);
  return (
    <Card className="space-y-2 p-4 text-sm">
      <button type="button" className="font-display text-lg font-semibold" aria-expanded={open} onClick={() => setOpen(!open)}>
        Communications log {open ? "▾" : "▸"}
      </button>
      {open && !d && <p className="text-[var(--ink-muted)]">Loading…</p>}
      {open && d && (
        <>
          {d.familyNeeds.some((f) => f.needsLanguageSupport) && (
            <p className="rounded-md bg-amber-50 p-2">
              Language support: {d.familyNeeds.filter((f) => f.needsLanguageSupport).map((f) => `${f.name} (${f.language})`).join(", ")}. Arrange translated letters or an interpreter for meetings.
            </p>
          )}
          <h3 className="font-semibold">Alerts in eSEND</h3>
          {d.notifications.length ? (
            <ul className="space-y-1">
              {d.notifications.map((n) => (
                <li key={n.id}>
                  {when(n.at)}: {n.title}, to {n.to} ({n.toRole}) {n.readAt ? <Badge tone="ok">read {when(n.readAt)}</Badge> : <Badge tone="warn">not read yet</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[var(--ink-muted)]">None yet.</p>
          )}
          <h3 className="font-semibold">Emails to the family</h3>
          {d.familyEmails.length ? (
            <ul className="space-y-1">
              {d.familyEmails.map((e) => (
                <li key={e.id}>
                  {when(e.at)}: {KIND[e.kind] ?? e.kind}, to {e.to}{" "}
                  <Badge tone={e.status === "SENT" ? "ok" : e.status === "FAILED" ? "danger" : "warn"}>
                    {e.status === "SENT" ? `sent ${e.sentAt ? when(e.sentAt) : ""}` : e.status === "FAILED" ? "failed" : e.heldUntil ? `held until ${when(e.heldUntil)} (quiet hours)` : "waiting to send"}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[var(--ink-muted)]">None yet. Text messages and posted letters are not connected yet.</p>
          )}
        </>
      )}
    </Card>
  );
}
