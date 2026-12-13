"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { useDraft } from "@/lib/drafts";

type Note = { id: string; body: string; createdAt: string; sharedAt: string | null };

/** U10: working notes only the author sees, until they share one with the SENCo. */
export function ProviderNotes({ pupilId }: { pupilId: string }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const draft = useDraft(`provider-note:${pupilId}`);
  const text = draft.value;
  const setText = draft.setValue;
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/provider-notes?pupilId=${pupilId}`);
    if (r.ok) setNotes((await r.json()).notes);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  const post = async (body: object, ok: string) => {
    const r = await fetch("/api/provider-notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setMsg(r.ok ? ok : "Not saved.");
    if (r.ok) await load();
    return r.ok;
  };
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">My private notes</h2>
      <p className="text-[var(--ink-muted)]">Only you see these. Share a note and it goes to the SENCo as an observation. They are still part of the child&apos;s record and can be asked for under a subject access request.</p>
      <textarea data-no-draft className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1" rows={3} value={text} onChange={(e) => setText(e.target.value)} onBlur={draft.saveNow} aria-label="New note" />
      <Button size="sm" disabled={!text.trim()} onClick={async () => { if (await post({ pupilId, body: text }, "Saved.")) draft.clear(); }}>
        Save note
      </Button>
      <ul className="space-y-1">
        {notes.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-2">
            <span>{new Date(n.createdAt).toLocaleDateString("en-GB")}: {n.body}</span>
            {n.sharedAt ? <Badge tone="info">shared</Badge> : <Button size="sm" variant="ghost" onClick={() => void post({ shareId: n.id }, "Shared with the SENCo.")}>Share with the SENCo</Button>}
          </li>
        ))}
      </ul>
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}
