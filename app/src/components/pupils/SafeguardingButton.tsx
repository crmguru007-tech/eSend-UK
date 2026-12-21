"use client";

import { useState } from "react";
import { Button, Card } from "@/components/ui/primitives";
import { EMERGENCY_NOTICE } from "@/lib/concerns";

/** R1: raise a safeguarding concern from the pupil's page in two clicks: open, write, send. */
export function SafeguardingButton({ pupilId }: { pupilId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [aboutAdult, setAboutAdult] = useState(false);
  const [aboutHead, setAboutHead] = useState(false);
  if (!open)
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => { setOpen(true); setMsg(null); }}>
          Raise a safeguarding concern
        </Button>
        {msg && <span role="status" className="text-sm">{msg}</span>}
      </span>
    );
  return (
    <Card className="space-y-2 border-rose-300 bg-rose-50/60 p-3 text-sm">
      <p className="font-semibold text-rose-900">{EMERGENCY_NOTICE}</p>
      <p className="text-xs text-rose-950/80">
        This goes straight to the school&apos;s designated safeguarding lead and the headteacher, and to nobody else. It does not
        leave the school: only they decide whether anyone outside needs to be told. (Care provider staff: it goes to your Registered Care Manager.)
      </p>
      <label className="block">
        <span className="sr-only">What you are worried about</span>
        <textarea autoFocus className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="What you saw or heard, when, and who was involved" />
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={aboutAdult} onChange={(e) => { setAboutAdult(e.target.checked); if (!e.target.checked) setAboutHead(false); }} />
        This is about an adult who works or volunteers with children (the safeguarding lead will refer it to the LADO)
      </label>
      {aboutAdult && (
        <label className="flex items-center gap-2 pl-5 text-xs">
          <input type="checkbox" checked={aboutHead} onChange={(e) => setAboutHead(e.target.checked)} />
          The adult is the headteacher (the headteacher will not be told; it goes to the safeguarding lead only)
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!text.trim() || busy}
          onClick={async () => {
            setBusy(true);
            const res = await fetch("/api/concerns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pupilId, type: "SAFEGUARDING_ROUTE", body: text, aboutAdult, aboutHeadteacher: aboutAdult && aboutHead }) });
            setBusy(false);
            if (res.ok) {
              setText("");
              setAboutAdult(false);
              setAboutHead(false);
              setOpen(false);
              setMsg("Sent to the safeguarding lead and headteacher. Thank you.");
            } else {
              const d = await res.json().catch(() => ({}));
              setMsg(`It was not sent (${d.error ?? res.status}). Please tell the safeguarding lead directly.`);
            }
          }}
        >
          Send to the safeguarding lead
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}
