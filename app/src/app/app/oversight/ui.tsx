"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

/** 360 feedback (video 7): the SLT lead for SEND records that they have acted on an escalation. */
export function ActedOn({ id }: { id: string }) {
  const [done, setDone] = useState(false);
  const [err, setErr] = useState(false);
  if (done) return <span className="text-xs">Marked as acted on.</span>;
  return (
    <span>
      <Button
        size="sm"
        variant="ghost"
        onClick={async () => {
          const r = await fetch("/api/actions", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, sltActed: true }) });
          if (r.ok) setDone(true);
          else setErr(true);
        }}
      >
        Mark as acted on
      </Button>
      {err && <span className="text-xs text-red-700"> Could not save.</span>}
    </span>
  );
}
