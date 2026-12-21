"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card } from "@/components/ui/primitives";
import { ContactPreferences } from "@/components/session/ContactPreferences";

type Alert = { id: string; title: string; link: string; createdAt: string; readAt: string | null };

export function Alerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const [a, p] = await Promise.all([fetch("/api/notifications"), fetch("/api/notifications/preferences")]);
    if (a.ok) setAlerts((await a.json()).notifications);
    if (p.ok) {
      const d = await p.json();
      setPrefs(d.preferences);
      setLabels(d.labels);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const read = (body: unknown) =>
    fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(() => load());

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold">Latest</h2>
          {alerts.some((a) => !a.readAt) && (
            <Button size="sm" variant="ghost" onClick={() => void read({ all: true })}>
              Mark all read
            </Button>
          )}
        </div>
        {alerts.length ? (
          <ul className="space-y-2">
            {alerts.map((a) => (
              <li key={a.id}>
                <Card className={`flex items-center justify-between gap-2 p-3 text-sm ${a.readAt ? "opacity-70" : "border-[var(--accent)]"}`}>
                  <Link href={a.link} onClick={() => void read({ ids: [a.id] })} className={a.readAt ? "" : "font-semibold"}>
                    {a.title}
                  </Link>
                  <span className="text-xs text-[var(--ink-muted)]">{new Date(a.createdAt).toLocaleString("en-GB")}</span>
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--ink-muted)]">No alerts yet.</p>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-lg font-semibold">How and when we contact you</h2>
        <ContactPreferences />
        <h2 className="font-display text-lg font-semibold">Which alerts you get</h2>
        <Card className="space-y-2 p-4 text-sm">
          {Object.entries(labels).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs[k] !== false}
                onChange={async (e) => {
                  const next = { ...prefs, [k]: e.target.checked };
                  setPrefs(next);
                  await fetch("/api/notifications/preferences", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
                }}
              />
              {label}
            </label>
          ))}
        </Card>
      </section>
    </div>
  );
}
