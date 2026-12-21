"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { SafeguardingNotifications } from "./SafeguardingNotifications";

type Concern = { id: string; type: string; status: string; body: string; targetType?: string | null; targetId?: string | null; createdAt: string; respondDueAt: string | null; raisedById: string; escalated: boolean; handles?: boolean };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const NEXT: Record<string, string | undefined> = { RAISED: "ACKNOWLEDGED", ACKNOWLEDGED: "RESPONDED", RESPONDED: "RESOLVED", ESCALATED: "RESOLVED" };

/** Raise and follow concerns, disputes, safeguarding referrals and plan-change recommendations (K1, K5, K6, J5). */
export function ConcernsPanel({
  pupilId,
  types,
  canHandle,
  canEscalate,
  targets = [],
}: {
  pupilId: string;
  /** N9: items of the plan in force that a concern can be about. */
  targets?: { type: "ProvisionItem" | "Outcome"; id: string; label: string }[];
  types: { value: string; label: string }[];
  canHandle: boolean;
  canEscalate: boolean;
}) {
  const [list, setList] = useState<Concern[]>([]);
  const [type, setType] = useState(types[0]?.value ?? "CONCERN");
  const [body, setBody] = useState("");
  const [about, setAbout] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const label = (t: string) => types.find((x) => x.value === t)?.label ?? t.replace(/_/g, " ").toLowerCase();

  const load = useCallback(async () => {
    const res = await fetch(`/api/concerns?pupilId=${encodeURIComponent(pupilId)}`);
    if (res.ok) setList((await res.json()).concerns);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function call(method: string, payload: unknown) {
    const res = await fetch("/api/concerns", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (!res.ok) setMsg("That did not work. Please try again.");
    else void load();
    return res.ok;
  }

  async function raise() {
    setMsg(null);
    const t = targets.find((x) => x.id === about);
    if (await call("POST", { pupilId, type, body, ...(t ? { targetType: t.type, targetId: t.id } : {}) })) {
      setBody("");
      setAbout("");
      setMsg("Sent. You can follow its status here.");
    }
  }

  return (
    <Card className="space-y-3 p-4 text-sm">
      <h2 className="font-semibold">Concerns and requests</h2>
      <ul className="space-y-2">
        {list.map((c) => (
          <li key={c.id} className="rounded-md border border-[var(--line)] p-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
              <Badge tone={c.type === "SAFEGUARDING_ROUTE" ? "danger" : "info"}>{label(c.type)}</Badge>
              <Badge tone={c.status === "RESOLVED" ? "ok" : c.status === "ESCALATED" ? "danger" : "warn"}>{c.status}</Badge>
              <span>{new Date(c.createdAt).toLocaleDateString("en-GB")}</span>
              {c.respondDueAt && c.status !== "RESOLVED" && <span>· response due {new Date(c.respondDueAt).toLocaleDateString("en-GB")}</span>}
            </div>
            {c.targetId && targets.find((t) => t.id === c.targetId) && <p className="mt-1 text-xs text-[var(--ink-muted)]">About {targets.find((t) => t.id === c.targetId)!.label}</p>}
            <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
            {c.handles && <SafeguardingNotifications concernId={c.id} />}
            {(canHandle || canEscalate || c.handles) && c.status !== "RESOLVED" && (
              <div className="mt-1 flex gap-3 text-xs">
                {(canHandle || c.handles) && NEXT[c.status] && (
                  <button className="underline" onClick={() => void call("PATCH", { id: c.id, status: NEXT[c.status] })}>
                    Mark {NEXT[c.status]!.toLowerCase()}
                  </button>
                )}
                {canEscalate && !c.escalated && c.type !== "PLAN_CHANGE_RECOMMENDATION" && (
                  <button className="underline" onClick={() => void call("POST", { escalateId: c.id })}>
                    Escalate (places a legal hold)
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
        {!list.length && <li className="text-[var(--ink-muted)]">Nothing raised that you can see.</li>}
      </ul>
      {types.length > 0 && (
        <div className="space-y-2">
          <select className={field} value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {targets.length > 0 && (
            <select className={`${field} ml-2`} value={about} onChange={(e) => setAbout(e.target.value)} aria-label="What it is about">
              <option value="">About the plan in general</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  About {t.label}
                </option>
              ))}
            </select>
          )}
          <textarea className={`${field} min-h-16 w-full`} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Describe the concern or request" />
          <Button size="sm" disabled={!body.trim()} onClick={() => void raise()}>
            Send
          </Button>
        </div>
      )}
      {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
