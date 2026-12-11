"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

type Entry = { date: string; event: string; agency: string | null; source: string };

/** A chronology for the request (APP-12): built from what eSEND already knows, plus entries added by hand. */
export function ChronologyPanel({ pupilId }: { pupilId: string }) {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [canAdd, setCanAdd] = useState(false);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ date: "", event: "", agency: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/chronology`);
    if (!r.ok) return;
    const j = await r.json();
    setRows(j.entries);
    setCanAdd(j.canAdd);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!rows) return null;
  async function add() {
    const r = await fetch(`/api/pupils/${pupilId}/chronology`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    setMsg(r.ok ? "Added." : "Could not add it: give a date in the past and what happened.");
    if (r.ok) setF({ date: "", event: "", agency: "" });
    void load();
  }
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Chronology</h2>
      <Card className="space-y-2 p-4 text-sm">
        <button type="button" className="text-left underline" onClick={() => setOpen(!open)}>
          {rows.length} event{rows.length === 1 ? "" : "s"} recorded. {open ? "Hide" : "Show"}
        </button>
        {msg && <p role="status" className="text-[var(--ink-muted)]">{msg}</p>}
        {open && (
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th scope="col" className="text-left">Date</th>
                <th scope="col" className="text-left">What happened</th>
                <th scope="col" className="text-left">Who</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap pr-2 align-top">{day(r.date)}</td>
                  <td className="pr-2 align-top">{r.event}</td>
                  <td className="align-top text-[var(--ink-muted)]">{r.agency ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {open && canAdd && (
          <div className="grid grid-cols-[auto_1fr_auto_auto] items-end gap-2">
            <input type="date" className={field} aria-label="Date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            <input className={field} placeholder="What happened" aria-label="What happened" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })} />
            <input className={field} placeholder="Agency" aria-label="Agency" value={f.agency} onChange={(e) => setF({ ...f, agency: e.target.value })} />
            <Button size="sm" variant="secondary" disabled={!f.date || !f.event.trim()} onClick={() => void add()}>
              Add
            </Button>
          </div>
        )}
      </Card>
    </section>
  );
}

type Link = { id: string; name: string; role: string; scope: string; startsAt: string; endsAt: string | null; basis: string | null; active: boolean; endedReason: string | null };
type Partner = { id: string; name: string; role: string; email: string };
const SCOPE: Record<string, string> = { READ: "Can read the record", PROVISION: "Can read and record provision", ADVICE: "Advice only" };

/** U13: time-limited access for professionals outside the school, with a basis and an end date. */
export function CaseLinksPanel({ pupilId }: { pupilId: string }) {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [f, setF] = useState({ userId: "", scope: "READ", endsAt: "", basis: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/case-links?pupilId=${pupilId}`);
    if (!r.ok) return;
    const j = await r.json();
    setLinks(j.links);
    setPartners(j.partners ?? []);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!links) return null;
  async function post(body: Record<string, unknown>, ok: string) {
    const r = await fetch("/api/case-links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : j.error === "END_DATE_REQUIRED" ? "Give an end date in the next two years." : `Could not do that (${j.error ?? r.status}).`);
    void load();
    return r.ok;
  }
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Professionals linked to this child</h2>
      <Card className="space-y-2 p-4 text-sm">
        {msg && <p role="status" className="text-[var(--ink-muted)]">{msg}</p>}
        {links.length === 0 && <p>No one outside the school is linked.</p>}
        <ul className="space-y-1">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {l.name} ({l.role.toLowerCase().replace(/_/g, " ")}): {SCOPE[l.scope] ?? l.scope}
                {l.endsAt ? `, until ${day(l.endsAt)}` : ""}
                {l.basis ? `. Basis: ${l.basis}` : ""}
                {l.endedReason ? `. Ended: ${l.endedReason}` : ""}
              </span>
              <span className="flex items-center gap-2">
                <Badge tone={l.active ? "ok" : "neutral"}>{l.active ? "Active" : "Ended"}</Badge>
                {l.active && (
                  <Button size="sm" variant="ghost" onClick={() => { const reason = window.prompt("Why is this access ending?"); if (reason) void post({ action: "end", id: l.id, reason }, "Access ended."); }}>
                    End access
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {partners.length > 0 && (
          <div className="space-y-2 border-t border-[var(--line)] pt-2">
            <p className="font-medium">Link a professional</p>
            <select className={field} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} aria-label="Professional">
              <option value="">Choose…</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}, {p.role.toLowerCase().replace(/_/g, " ")} ({p.email})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select className={field} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} aria-label="Access">
                <option value="READ">{SCOPE.READ}</option>
                <option value="PROVISION">{SCOPE.PROVISION}</option>
              </select>
              <label>
                Ends on (needed)
                <input type="date" className={field} value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} />
              </label>
            </div>
            <input className={field} placeholder="Basis (e.g. consent given 3 Dec, or the plan names them)" aria-label="Basis" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })} />
            <Button size="sm" variant="secondary" disabled={!f.userId || !f.endsAt || !f.basis.trim()} onClick={() => void post({ action: "grant", pupilId, ...f }, "Linked.").then((ok) => ok && setF({ userId: "", scope: "READ", endsAt: "", basis: "" }))}>
              Link
            </Button>
          </div>
        )}
      </Card>
    </section>
  );
}

type Hold = { id: string; kind: string; reason: string; reference: string | null; openedAt: string; liftedAt: string | null; liftReason: string | null };
const HOLD_LABELS: Record<string, string> = { MEDIATION: "Mediation", APPEAL: "Appeal to the Tribunal", OTHER: "Other dispute" };

/** P7: mediation or an appeal puts everything about the child on legal hold; nothing can be disposed of. */
export function LegalHoldPanel({ pupilId }: { pupilId: string }) {
  const [d, setD] = useState<{ holds: Hold[]; canPlace: boolean; canLift: boolean } | null>(null);
  const [f, setF] = useState({ kind: "MEDIATION", reason: "", reference: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/pupils/${pupilId}/legal-hold`);
    if (r.ok) setD(await r.json());
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!d?.canPlace) return null;
  async function post(body: Record<string, unknown>, ok: string) {
    const r = await fetch(`/api/pupils/${pupilId}/legal-hold`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `Could not do that (${j.error ?? r.status}).`);
    void load();
    return r.ok;
  }
  const active = d.holds.filter((h) => !h.liftedAt);
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Legal hold</h2>
      <Card className="space-y-2 p-4 text-sm">
        {msg && <p role="status" className="text-[var(--ink-muted)]">{msg}</p>}
        <p>{active.length ? "Everything about this child is on legal hold. Nothing can be disposed of until the hold is lifted." : "No legal hold. Place one when mediation or an appeal starts."}</p>
        <ul className="space-y-1">
          {d.holds.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {HOLD_LABELS[h.kind] ?? h.kind} from {day(h.openedAt)}: {h.reason}
                {h.reference ? ` (ref ${h.reference})` : ""}
                {h.liftedAt ? `. Lifted ${day(h.liftedAt)}: ${h.liftReason}` : ""}
              </span>
              <span className="flex items-center gap-2">
                <Badge tone={h.liftedAt ? "neutral" : "warn"}>{h.liftedAt ? "Lifted" : "In force"}</Badge>
                {!h.liftedAt && d.canLift && (
                  <Button size="sm" variant="ghost" onClick={() => { const reason = window.prompt("Why is the hold being lifted?"); if (reason) void post({ action: "lift", id: h.id, reason }, "Hold lifted."); }}>
                    Lift
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-2">
          <select className={field} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Kind">
            {Object.entries(HOLD_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          <input className={field} placeholder="Reason" aria-label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <input className={field} placeholder="Reference" aria-label="Reference" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          <Button size="sm" variant="secondary" disabled={!f.reason.trim()} onClick={() => void post({ action: "place", ...f }, "Legal hold placed.").then((ok) => ok && setF({ kind: "MEDIATION", reason: "", reference: "" }))}>
            Place hold
          </Button>
        </div>
      </Card>
    </section>
  );
}
