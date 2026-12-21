"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card } from "@/components/ui/primitives";

type View = {
  areaLabel: string;
  canOpen: boolean;
  advice: { id: string; pupilId: string; child: string; school: string; adviser: string; status: string; dueBy: string; overdue: boolean; signedOffAt: string | null }[];
  provision: { id: string; pupilId: string; child: string; school: string; ref: string; wording: string; assignee: string | null; expected: number; delivered: number; missed: number }[];
};
type AreaData = {
  view: View | null;
  officers: { named: { id: string; name: string; role: string; area: string }[]; candidates: { id: string; name: string; role: string; email: string }[] } | null;
  areas: Record<string, string>;
  advisers: { id: string; name: string }[];
};
type Deleg = {
  canDelegate: boolean;
  delegations: { id: string; from: string; to: string; mine: boolean; startsAt: string; endsAt: string; reason: string }[];
  colleagues: { id: string; name: string }[];
};
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function AreaWork() {
  const [area, setArea] = useState<AreaData | null>(null);
  const [del, setDel] = useState<Deleg | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ toUserId: "", endsAt: "", reason: "" });
  const [officer, setOfficer] = useState({ userId: "", area: "HEALTH" });
  const [reassign, setReassign] = useState<Record<string, { to: string; reason: string }>>({});

  const load = useCallback(async () => {
    const [a, d] = await Promise.all([fetch("/api/area"), fetch("/api/delegations")]);
    if (a.ok) setArea(await a.json());
    if (d.ok) setDel(await d.json());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const post = async (url: string, body: object, ok: string) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `Not done (${d.error ?? r.status}).`);
    if (r.ok) await load();
    return r.ok;
  };

  return (
    <div className="space-y-6">
      {msg && <p role="status" className="text-sm">{msg}</p>}

      {del && (del.canDelegate || del.delegations.length > 0) && (
        <Card className="space-y-2 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">Acting for a colleague</h2>
          <p className="text-[var(--ink-muted)]">Ask a colleague in your service to act for you for a set time (up to 90 days). Everything they record shows both names.</p>
          {del.delegations.map((d) => (
            <p key={d.id} className="flex flex-wrap items-center gap-2">
              {d.mine ? `${d.to} acts for you` : `You act for ${d.from}`} from {day(d.startsAt)} to {day(d.endsAt)} ({d.reason})
              <Button size="sm" variant="ghost" onClick={() => void post("/api/delegations", { endId: d.id }, "Ended.")}>End now</Button>
            </p>
          ))}
          {del.canDelegate && (
            <div className="flex flex-wrap items-center gap-2">
              <select className={field} value={form.toUserId} onChange={(e) => setForm({ ...form, toUserId: e.target.value })} aria-label="Colleague">
                <option value="">Colleague…</option>
                {del.colleagues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <label className="flex items-center gap-1">until <input type="date" className={field} value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} /></label>
              <input className={field} placeholder="Reason (for example annual leave)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} aria-label="Reason" />
              <Button size="sm" disabled={!form.toUserId || !form.endsAt || !form.reason.trim()} onClick={async () => { if (await post("/api/delegations", { ...form, endsAt: `${form.endsAt}T23:59:00` }, "Done. They have been told.")) setForm({ toUserId: "", endsAt: "", reason: "" }); }}>
                Ask them to act for me
              </Button>
            </div>
          )}
        </Card>
      )}

      {area?.officers && (
        <Card className="space-y-2 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">Designated officers for your area</h2>
          <p className="text-[var(--ink-muted)]">The designated medical or clinical officer and the designated social care officer see all health or social care advice and provision in your area (SEND Code of Practice 3.46 to 3.52).</p>
          {area.officers.named.map((o) => (
            <p key={o.id} className="flex flex-wrap items-center gap-2">
              {o.name} <Badge tone="info">{area.areas[o.area] ?? o.area}</Badge>
              <Button size="sm" variant="ghost" onClick={() => void post("/api/area", { action: "officer", userId: o.id, area: null }, "Removed.")}>Remove</Button>
            </p>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <select className={field} value={officer.userId} onChange={(e) => setOfficer({ ...officer, userId: e.target.value })} aria-label="Person">
              <option value="">Person…</option>
              {area.officers.candidates.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.email})</option>)}
            </select>
            <select className={field} value={officer.area} onChange={(e) => setOfficer({ ...officer, area: e.target.value })} aria-label="Role">
              {Object.entries(area.areas).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <Button size="sm" disabled={!officer.userId} onClick={() => void post("/api/area", { action: "officer", ...officer }, "Named.")}>Name</Button>
          </div>
        </Card>
      )}

      {area?.view && (
        <>
          <Card className="space-y-2 p-4 text-sm">
            <h2 className="font-display text-lg font-semibold">{area.view.areaLabel}: advice in your area</h2>
            {area.view.advice.length === 0 && <p className="text-[var(--ink-muted)]">No advice requests yet.</p>}
            {area.view.advice.map((a) => (
              <div key={a.id} className="space-y-1 border-b border-[var(--line)] pb-2">
                <p className="flex flex-wrap items-center gap-2">
                  {area.view?.canOpen ? <Link className="underline" href={`/app/pupils/${a.pupilId}`}>{a.child}</Link> : a.child} · {a.school} · {a.adviser} · due {day(a.dueBy)}
                  <Badge tone={a.overdue ? "danger" : a.status === "SUBMITTED" ? "ok" : "warn"}>{a.overdue ? "overdue" : a.status.toLowerCase().replace(/_/g, " ")}</Badge>
                  {a.signedOffAt && <Badge tone="ok">signed off {day(a.signedOffAt)}</Badge>}
                  {a.status === "SUBMITTED" && !a.signedOffAt && <Button size="sm" onClick={() => void post("/api/area", { action: "signoff", adviceId: a.id }, "Signed off.")}>Sign off</Button>}
                </p>
                {["REQUESTED", "CHANGES_REQUESTED"].includes(a.status) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select className={field} value={reassign[a.id]?.to ?? ""} onChange={(e) => setReassign({ ...reassign, [a.id]: { to: e.target.value, reason: reassign[a.id]?.reason ?? "" } })} aria-label="Give to">
                      <option value="">Give to another adviser…</option>
                      {area.advisers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                    <input className={field} placeholder="Reason" value={reassign[a.id]?.reason ?? ""} onChange={(e) => setReassign({ ...reassign, [a.id]: { to: reassign[a.id]?.to ?? "", reason: e.target.value } })} aria-label="Reason" />
                    <Button size="sm" variant="secondary" disabled={!reassign[a.id]?.to || !reassign[a.id]?.reason.trim()} onClick={() => void post("/api/area", { action: "reassign", adviceId: a.id, toUserId: reassign[a.id].to, reason: reassign[a.id].reason }, "Reassigned.")}>
                      Reassign
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </Card>
          <Card className="space-y-2 p-4 text-sm">
            <h2 className="font-display text-lg font-semibold">Provision in plans (last 6 weeks)</h2>
            {area.view.provision.length === 0 && <p className="text-[var(--ink-muted)]">No provision of this kind in current plans.</p>}
            {area.view.provision.map((p) => (
              <p key={p.id}>
                {area.view?.canOpen ? <Link className="underline" href={`/app/pupils/${p.pupilId}`}>{p.child}</Link> : p.child} · {p.school} · {p.ref}: {p.wording.slice(0, 120)} · {p.assignee ?? <Badge tone="danger">no one delivering</Badge>} · {p.delivered} of {p.expected} delivered{p.missed ? `, ${p.missed} missed or not recorded` : ""}
              </p>
            ))}
          </Card>
        </>
      )}
      {area && !area.view && !area.officers && del && !del.canDelegate && <p className="text-sm text-[var(--ink-muted)]">Nothing here for your role.</p>}
    </div>
  );
}
