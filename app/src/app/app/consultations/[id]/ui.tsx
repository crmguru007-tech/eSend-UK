"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

export function ConsultationAnswer({ id }: { id: string }) {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <textarea className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1" rows={4} aria-label="Your school's response" placeholder="Can your school meet the child's needs as proposed?" value={text} onChange={(e) => setText(e.target.value)} />
      <Button
        size="sm"
        disabled={!text.trim()}
        onClick={async () => {
          const r = await fetch("/api/plans/proposals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "consult", consultationId: id, text }) });
          setMsg(r.ok ? "Sent to the council." : "Could not send it.");
        }}
      >
        Send
      </Button>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
