"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Complaint = { id: string; body: string; status: string; ackDueAt: string; acknowledgedAt: string | null; outcome: string | null; createdAt: string };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

/** Q17 and Q21: the family's data protection page: the notice, and complaints with their progress. */
export default function YourDataPage() {
  const [list, setList] = useState<Complaint[]>([]);
  const [body, setBody] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/complaints");
    if (r.ok) setList((await r.json()).complaints);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function send() {
    const r = await fetch("/api/dpo/complaints", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body }) });
    setMsg(r.ok ? "Sent. The school must acknowledge it within 30 days and tell you what it found." : "That did not send. Please try again.");
    if (r.ok) setBody("");
    void load();
  }
  return (
    <div className="rise-in mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold">Your data</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Read <Link className="underline" href="/privacy">how we use information</Link>. On your child&apos;s page, open &ldquo;Who can see this record&rdquo; to see who can see it and who has looked.
        </p>
      </div>
      <Card className="space-y-2 p-4 text-sm">
        <h2 className="font-semibold">Make a data protection complaint</h2>
        <p className="text-[var(--ink-muted)]">
          For example, if you think information is wrong, was shared when it should not have been, or a request was not answered. The school will acknowledge it within 30 days. You can also complain to the Information Commissioner&apos;s Office (ico.org.uk).
        </p>
        <textarea className="w-full rounded-md border border-[var(--line)] px-2 py-1" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What happened, and what would you like the school to do?" />
        <Button size="sm" disabled={!body.trim()} onClick={() => void send()}>
          Send complaint
        </Button>
        {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
      </Card>
      {list.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Your complaints</h2>
          {list.map((c) => (
            <Card key={c.id} className="space-y-1 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                <Badge tone={c.status === "RESPONDED" || c.status === "CLOSED" ? "ok" : "warn"}>{c.status.toLowerCase()}</Badge>
                Sent {day(c.createdAt)}
                {!c.acknowledgedAt && <> · to be acknowledged by {day(c.ackDueAt)}</>}
              </div>
              <p className="whitespace-pre-wrap">{c.body}</p>
              {c.outcome && <p className="text-[var(--ink-muted)]">Response: {c.outcome}</p>}
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
