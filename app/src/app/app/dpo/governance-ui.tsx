"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const errText = async (r: Response) => String((await r.json().catch(() => ({}))).error ?? r.status).replace(/_/g, " ").toLowerCase();

type Complaint = { id: string; body: string; status: string; ackDueAt: string; acknowledgedAt: string | null; outcome: string | null; createdAt: string };

/** Q17: data protection complaints with their due dates and outcomes. */
export function Complaints() {
  const [list, setList] = useState<Complaint[]>([]);
  const [out, setOut] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/complaints");
    if (r.ok) setList((await r.json()).complaints);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function step(id: string, s: string) {
    const r = await post("/api/dpo/complaints", { id, step: s, outcome: out[id] });
    setMsg(r.ok ? "Saved. The person has been told." : `Not saved: ${await errText(r)}`);
    void load();
  }
  const now = Date.now();
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Data protection complaints</h2>
      <p className="text-sm text-[var(--ink-muted)]">Acknowledge each within 30 days, look into it without undue delay, and tell the person the outcome (Data (Use and Access) Act 2025, in force 19 June 2026).</p>
      {!list.length && <Card className="p-3 text-sm text-[var(--ink-muted)]">No complaints.</Card>}
      {list.map((c) => (
        <Card key={c.id} className="space-y-2 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
            <Badge tone={c.status === "CLOSED" || c.status === "RESPONDED" ? "ok" : !c.acknowledgedAt && new Date(c.ackDueAt).getTime() < now ? "danger" : "warn"}>{c.status.toLowerCase()}</Badge>
            received {day(c.createdAt)}
            {!c.acknowledgedAt && <> · acknowledge by {day(c.ackDueAt)}</>}
          </div>
          <p className="whitespace-pre-wrap">{c.body}</p>
          {c.outcome && <p className="text-[var(--ink-muted)]">Outcome: {c.outcome}</p>}
          {c.status !== "CLOSED" && (
            <div className="flex flex-wrap items-center gap-2">
              {c.status === "RECEIVED" && (
                <Button size="sm" variant="secondary" onClick={() => void step(c.id, "acknowledge")}>
                  Acknowledge
                </Button>
              )}
              {c.status !== "RESPONDED" && (
                <>
                  <input className={`${field} min-w-64 flex-1`} placeholder="What you found and what you did" value={out[c.id] ?? ""} onChange={(e) => setOut({ ...out, [c.id]: e.target.value })} />
                  <Button size="sm" disabled={!out[c.id]?.trim()} onClick={() => void step(c.id, "respond")}>
                    Send outcome
                  </Button>
                </>
              )}
              {c.status === "RESPONDED" && (
                <Button size="sm" variant="ghost" onClick={() => void step(c.id, "close")}>
                  Close
                </Button>
              )}
            </div>
          )}
        </Card>
      ))}
      {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
    </section>
  );
}

type Approval = { id: string; kind: string; reason: string; status: string; requestedById: string; createdAt: string; decidedAt: string | null };

/** Q14: bulk exports need a second person. */
export function ExportApprovals({ isHead }: { isHead: boolean }) {
  const [rows, setRows] = useState<Approval[]>([]);
  const [me, setMe] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/export-approvals");
    if (r.ok) {
      const d = await r.json();
      setRows(d.approvals);
      setMe(d.me);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(body: unknown, ok: string) {
    const r = await post("/api/dpo/export-approvals", body);
    setMsg(r.ok ? ok : `Not done: ${await errText(r)}`);
    void load();
  }
  const ready = rows.find((r) => r.status === "APPROVED" && r.requestedById === me);
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Bulk exports</h2>
      <Card className="space-y-2 p-3 text-sm">
        <p className="text-[var(--ink-muted)]">A whole-school export needs a second person (the headteacher or data protection officer) to approve it. Every download is logged.</p>
        {isHead && (
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${field} min-w-64 flex-1`} placeholder="Why the export is needed" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button size="sm" variant="secondary" disabled={!reason.trim()} onClick={() => void act({ action: "request", kind: "SCHOOL_EXPORT", reason }, "Asked. The other person has been told.")}>
              Ask to export everything
            </Button>
          </div>
        )}
        {ready && (
          <p>
            Approved.{" "}
            <a className="underline" href="/api/school/export">
              Download all school records
            </a>{" "}
            (one download, within 7 days of approval).
          </p>
        )}
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {day(r.createdAt)} · {r.reason} <Badge tone={r.status === "APPROVED" ? "ok" : r.status === "PENDING" ? "warn" : "neutral"}>{r.status.toLowerCase()}</Badge>
              </span>
              {r.status === "PENDING" && r.requestedById !== me && (
                <span className="flex gap-2">
                  <Button size="sm" onClick={() => void act({ action: "decide", id: r.id, approve: true }, "Approved.")}>
                    Approve
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void act({ action: "decide", id: r.id, approve: false }, "Refused.")}>
                    Refuse
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
      </Card>
    </section>
  );
}

type Policy = { recordType: string; label: string; years: number; owner: string | null; source: string | null; set: boolean };

/** Q18 and Q19: records of processing, and retention periods by case outcome. */
export function RecordsAndRetention() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [edit, setEdit] = useState<Record<string, { years: string; owner: string; source: string }>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/dpo/retention");
    if (r.ok) setPolicies((await r.json()).due.policies ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function save(p: Policy) {
    const e = edit[p.recordType];
    const r = await post("/api/dpo/retention", { action: "setPolicy", recordType: p.recordType, years: Number(e.years), owner: e.owner, source: e.source });
    setMsg(r.ok ? "Saved." : `Not saved: ${await errText(r)}`);
    void load();
  }
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Records of processing and retention by outcome</h2>
      <Card className="space-y-3 p-3 text-sm">
        <p>
          <a className="underline" href="/api/dpo/ropa">
            Download the records of processing activities
          </a>{" "}
          (a draft to check, as a spreadsheet).
        </p>
        <p className="text-[var(--ink-muted)]">Years are counted from the child&apos;s date of birth. Where more than one applies, the longest is used. Each needs an owner and a source.</p>
        <table className="w-full text-left">
          <thead>
            <tr className="text-xs text-[var(--ink-muted)]">
              <th scope="col">Case outcome</th>
              <th scope="col">Years</th>
              <th scope="col">Owner</th>
              <th scope="col">Source</th>
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {policies.map((p) => {
              const e = edit[p.recordType] ?? { years: String(p.years), owner: p.owner ?? "", source: p.source ?? "" };
              const set = (k: keyof typeof e, v: string) => setEdit({ ...edit, [p.recordType]: { ...e, [k]: v } });
              return (
                <tr key={p.recordType} className="border-t border-[var(--line)]">
                  <th scope="row" className="py-1 font-normal">
                    {p.label} {!p.set && <Badge tone="warn">placeholder</Badge>}
                  </th>
                  <td>
                    <input className={`${field} w-16`} inputMode="numeric" value={e.years} onChange={(x) => set("years", x.target.value)} aria-label={`Years for ${p.label}`} />
                  </td>
                  <td>
                    <input className={field} value={e.owner} onChange={(x) => set("owner", x.target.value)} aria-label={`Owner for ${p.label}`} />
                  </td>
                  <td>
                    <input className={field} value={e.source} placeholder="e.g. IRMS toolkit" onChange={(x) => set("source", x.target.value)} aria-label={`Source for ${p.label}`} />
                  </td>
                  <td>
                    <Button size="sm" variant="secondary" disabled={!e.owner.trim() || !e.source.trim()} onClick={() => edit[p.recordType] && void save(p)}>
                      Save
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
      </Card>
    </section>
  );
}
