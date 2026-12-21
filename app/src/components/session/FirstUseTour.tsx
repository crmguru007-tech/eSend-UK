"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/primitives";

/** W14: a short tour on the person's home page the first time they sign in. Only "seen" is stored, in this browser. */
export function FirstUseTour({ userId, home, steps }: { userId: string; home: string; steps: { title: string; text: string }[] }) {
  const path = usePathname();
  const key = `esend-tour-done:${userId}`;
  const [show, setShow] = useState(false);
  const [i, setI] = useState(0);
  useEffect(() => {
    try {
      setShow(path === home && steps.length > 0 && !localStorage.getItem(key));
    } catch {
      setShow(false);
    }
  }, [path, home, key, steps.length]);
  if (!show) return null;
  const done = () => {
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* ignore */
    }
    setShow(false);
  };
  const s = steps[i];
  return (
    <section role="dialog" aria-labelledby="tour-title" aria-modal="false" className="mb-4 space-y-2 rounded-xl border border-[var(--accent)] bg-white p-4 text-sm shadow-sm">
      <p className="text-xs text-[var(--ink-muted)]">{i + 1} of {steps.length}</p>
      <h2 id="tour-title" className="font-display text-lg font-semibold">{s.title}</h2>
      <p>{s.text}</p>
      <div className="flex gap-2">
        {i > 0 && <Button size="sm" variant="ghost" onClick={() => setI(i - 1)}>Back</Button>}
        {i < steps.length - 1 ? <Button size="sm" onClick={() => setI(i + 1)}>Next</Button> : <Button size="sm" onClick={done}>Finish</Button>}
        <Button size="sm" variant="ghost" onClick={done}>Skip the tour</Button>
      </div>
    </section>
  );
}
