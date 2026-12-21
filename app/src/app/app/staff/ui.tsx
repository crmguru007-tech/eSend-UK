"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  accessExpiresAt: string | null;
  accessRevokedAt: string | null;
  suspendedAt?: string | null;
  passwordSetRequired: boolean;
  mfaSetupPending?: boolean;
  restrictedSections: string[] | null;
  designatedSafeguardingLead?: boolean;
  sltSendLead?: boolean;
  regulatedActivity?: boolean;
  saferRecruitmentConfirmedAt?: string | null;
};
type Cover = { id: string; absentUserId: string; coverUserId: string; startsAt: string; endsAt: string };
type RowError = { row: number; field: string; message: string };

const ROLES: [string, string, boolean][] = [
  ["TA", "Teaching assistant", false],
  ["TEACHER", "Teacher", false],
  ["HEALTH_PROFESSIONAL", "Health professional", false],
  ["SOCIAL_WORKER", "Social worker", false],
  ["EXTERNAL_PROFESSIONAL", "Other professional", false],
  ["OTHER_PROVIDER", "Other provider", false],
  ["SENCO", "SENCo", true],
  ["SCHOOL_ADMIN", "School admin", true],
  ["HEADTEACHER", "Headteacher", true],
  ["DPO", "Data protection officer", true],
];
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const label = (role: string) => ROLES.find(([r]) => r === role)?.[1] ?? role.replace(/_/g, " ").toLowerCase();
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function StaffAdmin({ canInviteSenior, selfId, canNameDsl = false }: { canInviteSenior: boolean; selfId: string; canNameDsl?: boolean }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [covers, setCovers] = useState<Cover[]>([]);
  const [links, setLinks] = useState<{ name: string; url: string }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([fetch("/api/staff"), fetch("/api/staff/covers")]);
    if (s.ok) {
      const d = await s.json();
      setPeople([...d.staff, ...d.professionals.filter((p: Person) => !d.staff.some((x: Person) => x.id === p.id))]);
    }
    if (c.ok) setCovers((await c.json()).covers);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "someone";
  const active = people.filter((p) => !p.accessRevokedAt);

  async function call(url: string, body: unknown, ok: string) {
    setMsg(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(`Could not do that (${d.error ?? res.status}).`), null;
    setMsg(ok);
    void load();
    return d;
  }

  return (
    <div className="space-y-6">
      <Invite canInviteSenior={canInviteSenior} onInvited={(l) => { setLinks(l); void load(); }} />
      {links.length > 0 && (
        <Card className="space-y-2 border-amber-300 bg-amber-50/60 p-4 text-sm">
          <p className="font-semibold">Send each person their own link (valid 7 days). They set a password and an authenticator app.</p>
          <ul className="space-y-1">
            {links.map((l) => (
              <li key={l.url}>
                {l.name}: <code className="break-all">{l.url}</code>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {msg && <p className="text-sm text-[var(--ink-muted)]">{msg}</p>}

      {covers.length > 0 && (
        <section>
          <h2 className="mb-2 font-display text-lg font-semibold">Cover in place</h2>
          <ul className="space-y-2">
            {covers.map((c) => (
              <li key={c.id}>
                <Card className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <span>
                    <strong>{name(c.coverUserId)}</strong> covers {name(c.absentUserId)}, {day(c.startsAt)} to {day(c.endsAt)}
                  </span>
                  <Button size="sm" variant="ghost" onClick={async () => { await fetch(`/api/staff/covers?id=${c.id}`, { method: "DELETE" }); void load(); }}>
                    End cover now
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 font-display text-lg font-semibold">People</h2>
        <ul className="space-y-2">
          {people.map((p) => (
            <li key={p.id}>
              <PersonRow p={p} self={p.id === selfId} colleagues={active.filter((x) => x.id !== p.id)} call={call} canSetSections={canInviteSenior} canNameDsl={canNameDsl} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function PersonRow({
  p,
  self,
  colleagues,
  call,
  canSetSections,
  canNameDsl,
}: {
  p: Person;
  self: boolean;
  colleagues: Person[];
  call: (url: string, body: unknown, ok: string) => Promise<{ url?: string } | null>;
  canSetSections: boolean;
  canNameDsl: boolean;
}) {
  const [sections, setSections] = useState<string[] | null>(p.restrictedSections);
  const [showSections, setShowSections] = useState(false);
  const [mode, setMode] = useState<"expiry" | "cover" | "handover" | null>(null);
  const [date, setDate] = useState("");
  const [to, setTo] = useState("");
  const [revoke, setRevoke] = useState(true);
  const [link, setLink] = useState<string | null>(null);
  const expired = p.accessExpiresAt && new Date(p.accessExpiresAt) < new Date();
  return (
    <Card className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>{p.name}</strong> <span className="text-[var(--ink-muted)]">{p.email} · {label(p.role)}</span>
        </span>
        <span className="flex flex-wrap gap-1">
          {p.accessRevokedAt && <Badge tone="danger">access ended</Badge>}
          {!p.accessRevokedAt && p.passwordSetRequired && <Badge tone="warn">invited, not signed up</Badge>}
          {!p.accessRevokedAt && !p.passwordSetRequired && p.mfaSetupPending && <Badge tone="warn">two-step set-up pending</Badge>}
          {!p.accessRevokedAt && p.suspendedAt && <Badge tone="warn">paused: not used for 90 days</Badge>}
          {p.designatedSafeguardingLead && <Badge tone="info">safeguarding lead</Badge>}
          {p.sltSendLead && <Badge tone="info">SLT lead for SEND</Badge>}
          {p.saferRecruitmentConfirmedAt ? (
            <Badge tone="info">checks confirmed {day(p.saferRecruitmentConfirmedAt)}</Badge>
          ) : (
            !p.accessRevokedAt && p.regulatedActivity !== false && <Badge tone="warn">recruitment checks not confirmed</Badge>
          )}
          {!p.accessRevokedAt && p.accessExpiresAt && <Badge tone={expired ? "danger" : "info"}>{expired ? "expired" : "ends"} {day(p.accessExpiresAt)}</Badge>}
        </span>
      </div>
      {!p.accessRevokedAt && !self && (
        <div className="flex flex-wrap gap-3 text-xs">
          {p.suspendedAt && (
            <button className="underline" onClick={() => void call("/api/access/reactivate", { userId: p.id }, `${p.name}'s account is back on.`)}>
              Turn account back on
            </button>
          )}
          <button className="underline" onClick={() => setMode(mode === "expiry" ? null : "expiry")}>Set end date</button>
          <button className="underline" onClick={() => setMode(mode === "cover" ? null : "cover")}>Arrange cover</button>
          <button className="underline" onClick={() => setMode(mode === "handover" ? null : "handover")}>Leaver: hand over work</button>
          {(p.passwordSetRequired || p.mfaSetupPending) && (
            <button className="underline" onClick={async () => { const d = await call(`/api/staff/${p.id}/reinvite`, {}, "New link created."); if (d?.url) setLink(d.url); }}>
              {p.passwordSetRequired ? "New invite link" : "New set-up link"}
            </button>
          )}
          {canSetSections && (
            <button className="underline" onClick={() => setShowSections(!showSections)}>
              Hidden plan sections{sections?.length ? ` (${sections.join(", ")})` : ""}
            </button>
          )}
          {canNameDsl && ["SENCO", "HEADTEACHER", "TEACHER", "TA", "SCHOOL_ADMIN", "DPO"].includes(p.role) && (
            <button
              className="underline"
              title="The senior leader who manages the SEND department. Escalated and overdue actions go to them and the SENCo before the headteacher."
              onClick={async () => {
                const res = await fetch(`/api/staff/${p.id}/slt`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slt: !p.sltSendLead }) });
                if (res.ok) location.reload();
              }}
            >
              {p.sltSendLead ? "Remove as SLT lead for SEND" : "Name as SLT lead for SEND"}
            </button>
          )}
          {canNameDsl && ["SENCO", "TEACHER", "TA", "SCHOOL_ADMIN", "DPO"].includes(p.role) && (
            <button
              className="underline"
              onClick={async () => {
                const res = await fetch(`/api/staff/${p.id}/dsl`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dsl: !p.designatedSafeguardingLead }) });
                if (res.ok) location.reload();
              }}
            >
              {p.designatedSafeguardingLead ? "Remove as safeguarding lead" : "Name as safeguarding lead"}
            </button>
          )}
          {canNameDsl && (
            <button
              className="underline"
              title="Keeping Children Safe in Education, Part 3: confirm the single central record checks (enhanced DBS with barred list where in regulated activity, identity, right to work, references) are done."
              onClick={() =>
                void call(
                  "/api/staff/safer-recruitment",
                  { userId: p.id, confirmed: !p.saferRecruitmentConfirmedAt },
                  p.saferRecruitmentConfirmedAt ? "Confirmation removed." : `Safer recruitment checks confirmed for ${p.name}.`,
                )
              }
            >
              {p.saferRecruitmentConfirmedAt ? "Clear recruitment checks" : "Confirm recruitment checks"}
            </button>
          )}
          {canNameDsl && (
            <button className="underline" onClick={() => void call("/api/staff/safer-recruitment", { userId: p.id, confirmed: !!p.saferRecruitmentConfirmedAt, regulatedActivity: p.regulatedActivity === false }, "Saved.")}>
              {p.regulatedActivity === false ? "Mark as in regulated activity" : "Mark as not in regulated activity"}
            </button>
          )}
          <button className="underline text-red-700" onClick={() => void call("/api/access/revoke", { userId: p.id }, `${p.name}'s access has ended.`)}>
            End access now
          </button>
        </div>
      )}
      {link && <code className="block break-all text-xs">{link}</code>}
      {showSections && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span>Hide from {p.name}:</span>
          {["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"].map((k) => (
            <label key={k} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={!!sections?.includes(k)}
                onChange={(e) => setSections(e.target.checked ? [...(sections ?? []), k].sort() : (sections ?? []).filter((x) => x !== k))}
              />
              {k}
            </label>
          ))}
          <Button
            size="sm"
            onClick={async () => {
              const res = await fetch(`/api/staff/${p.id}/sections`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sections: sections ?? [] }) });
              if (res.ok) setShowSections(false);
            }}
          >
            Save
          </Button>
          <span className="text-[var(--ink-muted)]">School admins hide C, D, J and K unless you choose otherwise.</span>
        </div>
      )}
      {mode && (
        <div className="flex flex-wrap items-end gap-2">
          {mode !== "expiry" && (
            <select className={field} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">{mode === "cover" ? "Who covers?" : "Hand over to"}</option>
              {colleagues.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({label(c.role)})
                </option>
              ))}
            </select>
          )}
          {mode !== "handover" && (
            <label className="flex items-center gap-1">
              {mode === "expiry" ? "Access ends after" : "Until"}
              <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          )}
          {mode === "handover" && (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={revoke} onChange={(e) => setRevoke(e.target.checked)} /> End {p.name}&apos;s access now
            </label>
          )}
          <Button
            size="sm"
            disabled={(mode !== "handover" && !date && mode !== "expiry") || (mode !== "expiry" && !to)}
            onClick={async () => {
              if (mode === "expiry") await fetch(`/api/staff/${p.id}/expiry`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresAt: date || null }) });
              if (mode === "cover") await call(`/api/staff/${p.id}/cover`, { coverUserId: to, until: date }, "Cover arranged. It appears in their My Day.");
              if (mode === "handover") await call(`/api/staff/${p.id}/reassign`, { toUserId: to, revoke }, "Work handed over.");
              setMode(null);
              if (mode === "expiry") location.reload();
            }}
          >
            {mode === "expiry" ? (date ? "Save end date" : "Remove end date") : "Confirm"}
          </Button>
        </div>
      )}
    </Card>
  );
}

function Invite({ canInviteSenior, onInvited }: { canInviteSenior: boolean; onInvited: (links: { name: string; url: string }[]) => void }) {
  const [f, setF] = useState({ name: "", email: "", role: "TA" });
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<RowError[] | null>(null);
  const [checked, setChecked] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function single() {
    setMsg(null);
    const res = await fetch("/api/staff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: [f] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(d.errors?.map((e: RowError) => e.message).join("; ") || "Could not invite.");
    setF({ name: "", email: "", role: f.role });
    onInvited(d.invites);
  }

  async function upload(dryRun: boolean) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    form.set("dryRun", String(dryRun));
    const res = await fetch("/api/staff", { method: "POST", body: form });
    const d = await res.json().catch(() => ({}));
    if (d.message && !d.errors) return setMsg(d.message);
    setErrors(d.errors ?? []);
    if (dryRun) setChecked(d.errors?.length ? null : d.rows);
    else if (res.ok) {
      setChecked(null);
      setFile(null);
      onInvited(d.invites);
    }
  }

  return (
    <Card className="space-y-4 p-4 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <input className={field} placeholder="Full name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={field} type="email" placeholder="Work email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <select className={field} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          {ROLES.filter(([, , senior]) => canInviteSenior || !senior).map(([r, l]) => (
            <option key={r} value={r}>
              {l}
            </option>
          ))}
        </select>
        <Button disabled={!f.name.trim() || !f.email.trim()} onClick={() => void single()}>
          Invite
        </Button>
      </div>
      <div className="space-y-2 border-t border-[var(--line)] pt-3">
        <p className="text-[var(--ink-muted)]">Or upload a spreadsheet (.xlsx or .csv) with columns name, email and role. Every row is checked before anyone is invited.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input type="file" accept=".xlsx,.csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setChecked(null); setErrors(null); }} />
          <Button size="sm" variant="secondary" disabled={!file} onClick={() => void upload(true)}>
            Check file
          </Button>
          <Button size="sm" disabled={!file || checked === null} onClick={() => void upload(false)}>
            Invite {checked ?? ""} people
          </Button>
        </div>
        {errors && errors.length > 0 && (
          <ul className="list-disc pl-5 text-red-700">
            {errors.map((e, i) => (
              <li key={i}>
                Row {e.row}, {e.field}: {e.message}
              </li>
            ))}
          </ul>
        )}
        {checked !== null && <p className="text-[var(--ink-muted)]">All {checked} rows are ready.</p>}
      </div>
      {msg && <p className="text-red-700">{msg}</p>}
    </Card>
  );
}

type RolloverRow = { pupilId: string; name: string; from: string | null; to: string | null; leaver: boolean };

/** M2: move everyone up a year, with a preview first. */
export function YearRollover() {
  const [finalYear, setFinalYear] = useState("Year 6");
  const [plan, setPlan] = useState<RolloverRow[] | null>(null);
  const [endAssignments, setEndAssignments] = useState(true);
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg font-semibold">New academic year</h2>
      <Card className="space-y-3 p-4 text-sm">
        <p className="text-[var(--ink-muted)]">
          Moves every pupil up a year group. Pupils in the final year are marked as left; their records are kept. Plans and records are not changed.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            Final year group <input className={field} value={finalYear} onChange={(e) => setFinalYear(e.target.value)} />
          </label>
          <Button size="sm" variant="secondary" onClick={async () => { const r = await fetch(`/api/school/rollover?finalYear=${encodeURIComponent(finalYear)}`); if (r.ok) setPlan((await r.json()).plan); }}>
            Preview
          </Button>
        </div>
        {plan && (
          <>
            <ul className="max-h-64 overflow-auto">
              {plan.map((p) => (
                <li key={p.pupilId} className="flex justify-between gap-2 border-b border-[var(--line)] py-1">
                  <span>{p.name}</span>
                  <span className={p.to || p.leaver ? "" : "text-red-700"}>
                    {p.from ?? "no year group"} → {p.leaver ? "leaves" : p.to ?? "not recognised, left unchanged"}
                  </span>
                </li>
              ))}
            </ul>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={endAssignments} onChange={(e) => setEndAssignments(e.target.checked)} /> End teaching assistant and teacher assignments so new ones can be set
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input className={field} placeholder='Type "ROLL OVER" to confirm' value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <Button
                size="sm"
                disabled={confirm !== "ROLL OVER"}
                onClick={async () => {
                  const r = await fetch("/api/school/rollover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ finalYear, endAssignments, confirm }) });
                  const d = await r.json().catch(() => ({}));
                  setMsg(r.ok ? `Done: ${d.moved} moved up, ${d.left} left, ${d.skipped.length} unchanged, ${d.assignmentsEnded} assignments ended.` : "Could not roll over.");
                  setPlan(null);
                  setConfirm("");
                }}
              >
                Roll over
              </Button>
            </div>
          </>
        )}
        {msg && <p className="text-[var(--ink-muted)]">{msg}</p>}
      </Card>
    </section>
  );
}
