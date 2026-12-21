"use client";

import { WhyDue } from "@/components/ui/WhyDue";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const d = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const post = (url: string, body: unknown, method = "POST") =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

type Sar = { id: string; pupilName: string; requesterName: string; receivedAt: string; dueAt: string; status: string };
type Item = { type: string; id: string; at: string; body: string; suggest: string[] };
type Redaction = { type: string; id: string; reason: string };

export function Sars() {
  const [list, setList] = useState<Sar[]>([]);
  const [pupils, setPupils] = useState<{ id: string; legalName: string }[]>([]);
  const [f, setF] = useState({ pupilId: "", requesterName: "", requesterRelationship: "", receivedAt: "" });
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/sars");
    if (!r.ok) return;
    const j = await r.json();
    setList(j.requests);
    setPupils(j.pupils);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Subject access requests</h2>
      <Card className="flex flex-wrap items-end gap-2 p-3 text-sm">
        <select className={field} value={f.pupilId} onChange={(e) => setF({ ...f, pupilId: e.target.value })}>
          <option value="">Pupil…</option>
          {pupils.map((p) => (
            <option key={p.id} value={p.id}>
              {p.legalName}
            </option>
          ))}
        </select>
        <input className={field} placeholder="Requested by" value={f.requesterName} onChange={(e) => setF({ ...f, requesterName: e.target.value })} />
        <input className={field} placeholder="Relationship (e.g. parent)" value={f.requesterRelationship} onChange={(e) => setF({ ...f, requesterRelationship: e.target.value })} />
        <input type="date" className={field} value={f.receivedAt} onChange={(e) => setF({ ...f, receivedAt: e.target.value })} />
        <Button size="sm" disabled={!f.pupilId || !f.requesterName.trim()} onClick={async () => { await post("/api/dpo/sars", f); setF({ pupilId: "", requesterName: "", requesterRelationship: "", receivedAt: "" }); void load(); }}>
          Log request
        </Button>
      </Card>
      {list.map((r) => (
        <Card key={r.id} className="space-y-2 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>{r.pupilName}</strong> · requested by {r.requesterName} on {d(r.receivedAt)}
            </span>
            <span className="flex items-center gap-2">
              <Badge tone={r.status === "RELEASED" ? "ok" : new Date(r.dueAt) < new Date() ? "danger" : "warn"}>{r.status === "RELEASED" ? "released" : `respond by ${d(r.dueAt)}`}</Badge>
              <WhyDue rule="SAR" />
              {r.status === "OPEN" && (
                <button className="text-xs underline" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? "Close" : "Review and redact"}
                </button>
              )}
            </span>
          </div>
          {open === r.id && <SarReview id={r.id} onReleased={() => { setOpen(null); void load(); }} />}
        </Card>
      ))}
    </section>
  );
}

function SarReview({ id, onReleased }: { id: string; onReleased: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [red, setRed] = useState<Redaction[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    void fetch(`/api/dpo/sars/${id}`).then(async (r) => {
      if (!r.ok) return;
      const j = await r.json();
      setItems(j.draft.items);
      setRed(j.redactions);
    });
  }, [id]);
  const find = (i: Item) => red.find((x) => x.type === i.type && x.id === i.id);
  return (
    <div className="space-y-2">
      <p className="text-xs text-[var(--ink-muted)]">Suggestions are prompts, not decisions. Give a reason for every entry you withhold.</p>
      <ul className="max-h-[28rem] space-y-2 overflow-auto">
        {items.map((i) => {
          const r = find(i);
          return (
            <li key={`${i.type}-${i.id}`} className={`rounded-md border p-2 ${i.suggest.length ? "border-amber-300" : "border-[var(--line)]"}`}>
              <p className="text-xs text-[var(--ink-muted)]">
                {i.type} · {d(i.at)} {i.suggest.map((s) => <Badge key={s} tone="warn">{s}</Badge>)}
              </p>
              <p className="whitespace-pre-wrap">{i.body}</p>
              <label className="mt-1 flex items-center gap-2 text-xs">
                <input type="checkbox" checked={!!r} onChange={(e) => setRed(e.target.checked ? [...red, { type: i.type, id: i.id, reason: i.suggest[0] ?? "" }] : red.filter((x) => x !== r))} />
                Withhold
                {r && <input className={`${field} flex-1 text-xs`} placeholder="Reason" value={r.reason} onChange={(e) => setRed(red.map((x) => (x === r ? { ...x, reason: e.target.value } : x)))} />}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={async () => { const res = await post(`/api/dpo/sars/${id}`, { redactions: red }, "PATCH"); setMsg(res.ok ? "Saved." : "Every withheld entry needs a reason."); }}>
          Save
        </Button>
        <Button
          size="sm"
          onClick={async () => {
            const save = await post(`/api/dpo/sars/${id}`, { redactions: red }, "PATCH");
            if (!save.ok) return setMsg("Every withheld entry needs a reason.");
            const res = await post(`/api/dpo/sars/${id}`, {});
            if (!res.ok) return setMsg("Could not release.");
            const { pack } = await res.json();
            const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
            const a = document.createElement("a");
            a.href = url;
            a.download = "subject-access-disclosure.json";
            a.click();
            URL.revokeObjectURL(url);
            onReleased();
          }}
        >
          Release and download
        </Button>
      </div>
      {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
    </div>
  );
}

type Breach = {
  id: string;
  summary: string;
  detectedAt: string;
  status: string;
  risk: string | null;
  containedAt: string | null;
  icoDecision: string | null;
  icoReason: string | null;
  reportedToIcoAt: string | null;
};

export function Breaches() {
  const [list, setList] = useState<Breach[]>([]);
  const [summary, setSummary] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/breaches");
    if (r.ok) setList((await r.json()).breaches);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Breach log</h2>
      <Card className="flex gap-2 p-3 text-sm">
        <input className={`${field} flex-1`} placeholder="What happened" value={summary} onChange={(e) => setSummary(e.target.value)} />
        <Button size="sm" disabled={!summary.trim()} onClick={async () => { await post("/api/dpo/breaches", { summary }); setSummary(""); void load(); }}>
          Log incident
        </Button>
      </Card>
      {list.map((b) => (
        <BreachRow key={b.id} b={b} onChange={load} />
      ))}
    </section>
  );
}

function BreachRow({ b, onChange }: { b: Breach; onChange: () => void }) {
  const [f, setF] = useState({ risk: b.risk ?? "", icoDecision: b.icoDecision ?? "", icoReason: b.icoReason ?? "", reportedToIcoAt: b.reportedToIcoAt?.slice(0, 10) ?? "" });
  const [msg, setMsg] = useState<string | null>(null);
  const deadline = new Date(new Date(b.detectedAt).getTime() + 72 * 3600_000);
  const send = async (extra: Record<string, unknown>) => {
    const res = await post("/api/dpo/breaches", { id: b.id, ...f, risk: f.risk || undefined, icoDecision: f.icoDecision || undefined, reportedToIcoAt: f.reportedToIcoAt || undefined, ...extra }, "PATCH");
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Saved." : String(j.error ?? res.status).replace(/_/g, " ").toLowerCase());
    onChange();
  };
  return (
    <Card className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{b.summary}</strong>
        <Badge tone={b.status === "CLOSED" ? "ok" : "danger"}>{b.status.toLowerCase()}</Badge>
      </div>
      <p className="text-xs text-[var(--ink-muted)]">
        Found {new Date(b.detectedAt).toLocaleString("en-GB")}. If it must be reported to the ICO, that is normally within 72 hours of becoming aware (by {deadline.toLocaleString("en-GB")}).
      </p>
      {b.status !== "CLOSED" && (
        <div className="flex flex-wrap items-center gap-2">
          <select className={field} value={f.risk} onChange={(e) => setF({ ...f, risk: e.target.value })}>
            <option value="">Risk…</option>
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
          </select>
          <select className={field} value={f.icoDecision} onChange={(e) => setF({ ...f, icoDecision: e.target.value })}>
            <option value="">ICO decision…</option>
            <option value="REPORT">Report to the ICO</option>
            <option value="NOT_REPORT">Do not report</option>
          </select>
          <input className={`${field} flex-1`} placeholder="Reason for the decision" value={f.icoReason} onChange={(e) => setF({ ...f, icoReason: e.target.value })} />
          {f.icoDecision === "REPORT" && <input type="date" className={field} value={f.reportedToIcoAt} onChange={(e) => setF({ ...f, reportedToIcoAt: e.target.value })} />}
          {!b.containedAt && <Button size="sm" variant="secondary" onClick={() => void send({ contained: true })}>Mark contained</Button>}
          <Button size="sm" variant="secondary" onClick={() => void send({})}>Save</Button>
          <Button size="sm" onClick={() => void send({ close: true })}>Close</Button>
        </div>
      )}
      {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}

type Retention = {
  due: { years: number; pupils: { pupilId: string; name: string; dueAt: string; blockedBy: string[] }[]; withdrawnMedia: number };
  requests: { id: string; scope: string; pupilId: string | null; reason: string; status: string; proposedById: string; createdAt: string; certificateId: string | null }[];
  certificates: { id: string; scope: string; createdAt: string; detailsJson: Record<string, unknown> }[];
  me: string;
};

/** K9: records past their retention period, two-person disposal, and certificates. */
export function RetentionReview({ isHead = false }: { isHead?: boolean }) {
  const [data, setData] = useState<Retention | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/retention");
    if (r.ok) setData(await r.json());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const act = async (body: Record<string, unknown>, ok: string) => {
    const r = await post("/api/dpo/retention", body);
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : String(j.error ?? r.status).replace(/_/g, " ").toLowerCase());
    void load();
  };
  if (!data) return null;
  const name = (id: string | null) => data.due.pupils.find((p) => p.pupilId === id)?.name ?? "a former pupil";
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Retention and disposal</h2>
      <p className="text-sm text-[var(--ink-muted)]">
        Records are kept until the pupil&apos;s date of birth plus {data.due.years} years, and only after they have left. This is a placeholder period until your retention schedule is agreed. Nothing is deleted without a second person approving.
      </p>
      <Card className="space-y-2 p-3 text-sm">
        <h3 className="font-medium">Due now</h3>
        {data.due.pupils.length === 0 && data.due.withdrawnMedia === 0 && <p className="text-[var(--ink-muted)]">Nothing is due.</p>}
        {data.due.pupils.map((p) => (
          <div key={p.pupilId} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {p.name} · due {d(p.dueAt)}
            </span>
            {p.blockedBy.length ? (
              <Badge tone="warn">{p.blockedBy.join(", ").replace(/_/g, " ").toLowerCase()}</Badge>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => void act({ action: "propose", scope: "PUPIL_RECORD", pupilId: p.pupilId, reason: "Retention period ended" }, "Proposed. Another person must approve it.")}>
                Propose disposal
              </Button>
            )}
          </div>
        ))}
        {data.due.withdrawnMedia > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{data.due.withdrawnMedia} photos or samples whose consent was withdrawn</span>
            <Button size="sm" variant="secondary" onClick={() => void act({ action: "propose", scope: "WITHDRAWN_MEDIA", reason: "Consent withdrawn" }, "Proposed. Another person must approve it.")}>
              Propose disposal
            </Button>
          </div>
        )}
      </Card>
      {data.requests.filter((r) => r.status === "PROPOSED").map((r) => (
        <Card key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          <span>
            Dispose of {r.scope === "PUPIL_RECORD" ? `the record of ${name(r.pupilId)}` : r.scope === "CONTRACT_END" ? "every record the school holds (end of contract)" : "withdrawn-consent media"} · proposed {d(r.createdAt)}
          </span>
          {r.proposedById === data.me ? (
            <Badge tone="neutral">waiting for a second person</Badge>
          ) : (
            <span className="flex gap-2">
              <Button size="sm" onClick={() => confirm("This permanently deletes these records and cannot be undone. Continue?") && void act({ action: "approve", id: r.id }, "Done. A certificate has been issued.")}>
                Approve and delete
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void act({ action: "reject", id: r.id }, "Rejected.")}>
                Reject
              </Button>
            </span>
          )}
        </Card>
      ))}
      {data.certificates.length > 0 && (
        <Card className="p-3 text-sm">
          <h3 className="mb-1 font-medium">Deletion certificates</h3>
          <ul className="space-y-1">
            {data.certificates.map((c) => (
              <li key={c.id}>
                {d(c.createdAt)} · {c.scope === "PUPIL_RECORD" ? "pupil record" : "media"} · {String(c.detailsJson.rule ?? "")} ·{" "}
                <button
                  className="underline"
                  onClick={() => {
                    const url = URL.createObjectURL(new Blob([JSON.stringify({ certificateId: c.id, ...c.detailsJson }, null, 2)], { type: "application/json" }));
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `deletion-certificate-${c.id}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  download
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {isHead && (
        <Card className="space-y-2 p-3 text-sm">
          <h3 className="font-medium">End of contract</h3>
          <p className="text-[var(--ink-muted)]">Download everything first. Deleting everything then needs a second person to approve, and closes every account.</p>
          <div className="flex flex-wrap gap-2">
            <span className="text-[var(--ink-muted)]">Ask for the export under Bulk exports first.</span>
            <Button size="sm" variant="secondary" onClick={() => confirm("Propose deleting every record this school holds?") && void act({ action: "propose", scope: "CONTRACT_END", reason: "End of contract" }, "Proposed. Another person must approve it.")}>
              Propose deleting everything
            </Button>
          </div>
        </Card>
      )}
      {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
    </section>
  );
}
