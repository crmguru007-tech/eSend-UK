"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/primitives";

type Run = { id: string; status: string; startedAt: string; error?: string | null; summaryJson?: Record<string, number | string> | null };
type Detail = {
  leftOrNotOnRoll: { pupilId: string; name: string }[];
  differences: { pupilId: string; field: string; esend: string; mis: string }[];
  senRegisterNotOnESend: { upn: string; name: string; senStatus: string }[];
  eSendWithoutUpn: { pupilId: string; name: string }[];
};

const ERRORS: Record<string, string> = {
  MIS_NOT_CONFIGURED: "The MIS link is not set up yet.",
  REAUTH_REQUIRED: "Please confirm your password again before changing this.",
  REF_REQUIRED: "Enter the school's reference at the MIS provider.",
};

/** W2: set up and run the link to the school's MIS. Reads the roll and attendance; writes nothing back. */
export function MisPanel() {
  const [data, setData] = useState<{ config: { provider: string | null; ref: string | null }; runs: Run[]; canConfigure: boolean } | null>(null);
  const [provider, setProvider] = useState("");
  const [ref, setRef] = useState("");
  const [msg, setMsg] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/mis");
    if (!r.ok) return;
    const d = await r.json();
    setData(d);
    setProvider(d.config.provider ?? "");
    setRef(d.config.ref ?? "");
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setMsg("");
    const r = await fetch("/api/mis", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: provider || null, ref }) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Saved." : ERRORS[d.error] || d.error || "Could not save.");
    void load();
  }

  async function run() {
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch("/api/mis", { method: "POST" });
      const d = await r.json().catch(() => ({}));
      setMsg(d.status === "OK" ? "Read from the MIS." : ERRORS[d.error] || `The MIS could not be read (${d.error || r.status}).`);
      setDetail(d.detail ?? null);
      void load();
    } finally {
      setBusy(false);
    }
  }

  if (!data) return null;
  const last = data.runs[0];
  const s = last?.summaryJson;
  return (
    <div className="space-y-3 rounded-xl border border-[var(--line)] bg-white p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">MIS link</h2>
      <p className="text-[var(--ink-muted)]">
        eSEND reads the roll and attendance from your MIS each night, matched by UPN. It keeps year groups and attendance up to date and lists anything that does not match. It never changes your MIS, and it never adds pupils on its own.
      </p>
      {data.canConfigure && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="MIS connection" className="rounded-lg border border-[var(--line)] px-2 py-1.5" value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="">Not connected</option>
            <option value="http">Connected service</option>
            <option value="mock">Test data</option>
          </select>
          <input aria-label="School reference" className="rounded-lg border border-[var(--line)] px-2 py-1.5" placeholder="School reference" value={ref} onChange={(e) => setRef(e.target.value)} />
          <Button size="sm" onClick={() => void save()}>Save</Button>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button size="sm" variant="secondary" disabled={busy || !data.config.provider} onClick={() => void run()}>
          {busy ? "Reading…" : "Read the MIS now"}
        </Button>
        {last && (
          <span className="text-[var(--ink-muted)]">
            Last read {new Date(last.startedAt).toLocaleString("en-GB", { timeZone: "Europe/London" })}: {last.status === "OK" ? "worked" : `failed (${last.error})`}
          </span>
        )}
      </div>
      {msg && <p role="status">{msg}</p>}
      {s && (
        <ul className="list-disc pl-5 text-[var(--ink-muted)]">
          <li>{s.matched} pupils matched; {s.yearGroupsUpdated} year groups and {s.attendanceUpdated} attendance figures updated ({s.period}).</li>
          <li>{s.leftOrNotOnRoll} on eSEND but not on the MIS roll; {s.eSendWithoutUpn} with no UPN on eSEND.</li>
          <li>{s.differences} name, date of birth or SEN status differences; {s.senRegisterNotOnESend} on the MIS SEN register but not on eSEND.</li>
        </ul>
      )}
      {detail && (
        <div className="space-y-2">
          {detail.differences.length > 0 && (
            <div>
              <p className="font-medium">Differences to check (correct whichever is wrong)</p>
              <ul className="pl-5">
                {detail.differences.map((d, i) => (
                  <li key={i}><a className="underline" href={`/app/pupils/${d.pupilId}`}>{d.field}</a>: eSEND {d.esend}, MIS {d.mis}</li>
                ))}
              </ul>
            </div>
          )}
          {detail.leftOrNotOnRoll.length > 0 && (
            <div>
              <p className="font-medium">Not on the MIS roll (left, or UPN wrong?)</p>
              <ul className="pl-5">{detail.leftOrNotOnRoll.map((p) => <li key={p.pupilId}><a className="underline" href={`/app/pupils/${p.pupilId}`}>{p.name}</a></li>)}</ul>
            </div>
          )}
          {detail.senRegisterNotOnESend.length > 0 && (
            <div>
              <p className="font-medium">On the MIS SEN register but not on eSEND</p>
              <ul className="pl-5">{detail.senRegisterNotOnESend.map((p) => <li key={p.upn}>{p.name} ({p.senStatus === "E" ? "EHC plan" : "SEN support"})</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
