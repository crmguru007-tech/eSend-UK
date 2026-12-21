"use client";

import { useEffect, useState } from "react";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { Badge, Button, Card, EmptyState } from "@/components/ui/primitives";
import { useSession } from "@/components/session/SessionProvider";
import { homeForRole } from "@/lib/nav";
import { DELIVERY_REASONS } from "@/lib/delivery-reasons";
import { SupportPicker } from "./SupportPicker";

type Session = {
  id: string;
  pupilId: string;
  pupilName: string;
  pupilLegalName?: string;
  yearGroup?: string | null;
  tutorGroup?: string | null;
  provisionRef: string;
  provisionId: string;
  planVersionId: string;
  startsAt: string;
  unrecorded: boolean;
  status: string;
};

export default function MyDayPage() {
  const { user, loading: sessionLoading } = useSession();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  // A non-delivered outcome needs a reason (C9); the session waits here until one is picked.
  const [pending, setPending] = useState<{ id: string; status: string; reason: string; note: string } | null>(null);
  // D2: sessions ticked for a group record.
  const [group, setGroup] = useState<string[]>([]);
  const [groupReason, setGroupReason] = useState("");

  async function logGroup(status: string) {
    setMsg("");
    const res = await fetch("/api/delivery/group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionIds: group, status, reason: status === "DELIVERED" ? undefined : groupReason, durationMinutes: 30 }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(String(data.error || "Failed").replace(/_/g, " ").toLowerCase());
    setMsg(`Recorded ${data.recorded} sessions. Add any notes on each pupil separately.`);
    setGroup([]);
    setGroupReason("");
    await load();
  }

  async function load() {
    const res = await fetch("/api/my-day", { credentials: "include" });
    if (res.status === 403) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    const d = await res.json();
    setSessions(d.sessions || []);
    setLoading(false);
  }

  useEffect(() => {
    if (!sessionLoading && user) {
      if (!["SENCO", "TA", "TEACHER", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(user.role)) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      void load();
    }
  }, [sessionLoading, user]);

  async function log(s: Session, status: string, reason?: string, note?: string) {
    setMsg("");
    const res = await fetch("/api/delivery/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        expectedSessionId: s.id,
        provisionItemId: s.provisionId,
        pupilId: s.pupilId,
        planVersionId: s.planVersionId,
        status,
        reason: status === "DELIVERED" ? undefined : reason,
        note: note || undefined,
        occurredAt: s.startsAt,
        // N5: minutes and group size come from the provision's schedule unless changed.
      }),
    });
    const data = await res.json();
    if (!res.ok) setMsg(data.error || "Failed");
    else {
      setMsg(`Logged ${status}`);
      setPending(null);
      await load();
    }
  }

  if (forbidden && user) {
    return (
      <AccessDenied
        homeHref={homeForRole(user.role)}
        message="My Day is for staff who capture daily delivery (SENCo, TA, Teacher)."
      />
    );
  }

  const open = sessions.filter((s) => s.unrecorded).length;

  return (
    <div className="rise-in mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Capture</p>
        <h1 className="font-display text-3xl font-semibold tracking-tight">My Day</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">Unrecorded expected sessions stay highlighted until logged.</p>
      </div>

      {user && ["TA", "TEACHER", "SENCO"].includes(user.role) && <SupportPicker onChange={() => void load()} />}

      <div className="flex flex-wrap gap-2">
        <Badge tone={open ? "warn" : "ok"}>{open} open</Badge>
        <Badge tone="neutral">{sessions.length} total today</Badge>
      </div>

      {msg && (
        <p className="rounded-xl border border-[var(--accent-muted)] bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--accent-strong)]">
          {msg}
        </p>
      )}

      {group.length > 0 && (
        <Card className="sticky top-20 z-10 flex flex-wrap items-center gap-2 p-3 text-sm">
          <strong>{group.length} selected as one group session</strong>
          <Button size="sm" disabled={group.length < 2} onClick={() => void logGroup("DELIVERED")}>
            Delivered to all
          </Button>
          <select className="rounded-md border border-[var(--line)] bg-white px-2 py-1" value={groupReason} onChange={(e) => setGroupReason(e.target.value)}>
            <option value="">Not delivered: reason…</option>
            {Object.entries(DELIVERY_REASONS).map(([code, r]) => (
              <option key={code} value={code}>
                {r.label}
              </option>
            ))}
          </select>
          <Button size="sm" variant="secondary" disabled={group.length < 2 || !groupReason} onClick={() => void logGroup("MISSED")}>
            Not delivered to all
          </Button>
          <button className="text-xs underline" onClick={() => setGroup([])}>
            Clear
          </button>
        </Card>
      )}

      {loading || sessionLoading ? (
        <p className="text-sm text-[var(--ink-muted)]">Loading sessions…</p>
      ) : sessions.length ? (
        <ul className="space-y-3">
          {sessions.map((s) => (
            <li key={s.id}>
              <Card className={`p-4 ${s.unrecorded ? "border-amber-300 bg-amber-50/40" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {s.pupilName} · {s.provisionRef}
                    </p>
                    <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
                      {[s.yearGroup, s.tutorGroup ? `Class ${s.tutorGroup}` : null].filter(Boolean).join(" · ") ||
                        "Year unset"}
                    </p>
                    <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
                      {new Date(s.startsAt).toLocaleString("en-GB")} · {s.status}
                    </p>
                  </div>
                  <span className="flex items-center gap-2">
                    {s.unrecorded && (
                      <label className="flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={group.includes(s.id)}
                          onChange={(e) => setGroup(e.target.checked ? [...group, s.id] : group.filter((x) => x !== s.id))}
                        />
                        Group
                      </label>
                    )}
                    {s.unrecorded ? <Badge tone="warn">Needs log</Badge> : <Badge tone="ok">Recorded</Badge>}
                  </span>
                </div>
                {s.unrecorded && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => void log(s, "DELIVERED")}>
                      Delivered
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setPending({ id: s.id, status: "PARTIAL", reason: "", note: "" })}>
                      Partial
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPending({ id: s.id, status: "MISSED", reason: "", note: "" })}>
                      Not delivered
                    </Button>
                  </div>
                )}
                {s.unrecorded && pending?.id === s.id && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 text-sm">
                    <label className="flex flex-col gap-1">
                      Why?
                      <select
                        className="rounded-md border border-[var(--line)] bg-white px-2 py-1"
                        value={pending.reason}
                        onChange={(e) => setPending({ ...pending, reason: e.target.value })}
                      >
                        <option value="">Choose a reason</option>
                        {Object.entries(DELIVERY_REASONS).map(([code, r]) => (
                          <option key={code} value={code}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <input
                      className="flex-1 rounded-md border border-[var(--line)] bg-white px-2 py-1"
                      placeholder="Note (optional, goes to the SENCo for approval)"
                      maxLength={2000}
                      value={pending.note}
                      onChange={(e) => setPending({ ...pending, note: e.target.value })}
                    />
                    <Button size="sm" disabled={!pending.reason} onClick={() => void log(s, pending.status, pending.reason, pending.note)}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                      Cancel
                    </Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No sessions assigned today" body="Ask SENCo to schedule provision and assign you." />
      )}
    </div>
  );
}
