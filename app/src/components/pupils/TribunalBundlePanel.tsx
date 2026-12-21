"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

type Preview = {
  filename: string;
  totalPages: number;
  parts: { part: number; title: string; pages: number; limit?: number; overLimit: boolean }[];
  documents: { key: string; part: number; title: string; author: string; docType: string; date: string | null; firstPage: number; pages: number; uploaded: boolean }[];
  leftOutByYou: { key: string; title: string }[];
  excluded: { key: string; title: string; reason: string }[];
  checks: string[];
};

const field = "rounded-lg border border-[var(--line)] px-2 py-1.5 text-sm";

/** W10: the LA builds the SEND Tribunal bundle (Practice Direction 2025, Schedule One). */
export function TribunalBundlePanel({ pupilId }: { pupilId: string }) {
  const [open, setOpen] = useState(false);
  const [appealNumber, setAppealNumber] = useState("");
  const [hearingDate, setHearingDate] = useState("");
  const [extended, setExtended] = useState(false);
  const [redact, setRedact] = useState("");
  const [exclude, setExclude] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const body = (p: boolean) => ({ preview: p, appealNumber, hearingDate, extended, exclude, redact: redact.split(",").map((s) => s.trim()).filter(Boolean) });

  async function loadPreview(nextExclude = exclude) {
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch(`/api/pupils/${pupilId}/tribunal-bundle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body(true), exclude: nextExclude }) });
      const d = await r.json();
      if (!r.ok) setMsg(d.error || "Could not prepare the preview.");
      else setPreview(d);
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch(`/api/pupils/${pupilId}/tribunal-bundle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(false)) });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setMsg(d.error === "REAUTH_REQUIRED" ? "Please confirm your password again, then download." : d.error || "Could not build the bundle.");
        return;
      }
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = preview?.filename || "bundle.pdf";
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setBusy(false);
    }
  }

  function toggle(key: string) {
    const next = exclude.includes(key) ? exclude.filter((k) => k !== key) : [...exclude, key];
    setExclude(next);
    void loadPreview(next);
  }

  if (!open) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white p-4 text-sm">
        <button className="font-medium underline" onClick={() => setOpen(true)}>Prepare a Tribunal bundle</button>
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-[var(--line)] bg-white p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Tribunal bundle</h2>
      <p className="text-[var(--ink-muted)]">
        One PDF in the order the Tribunal&apos;s 2025 Practice Direction sets out: an index with links, pages numbered straight through, bookmarks, and documents in date order within each part.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Appeal number" className={field} placeholder="Appeal number" value={appealNumber} onChange={(e) => setAppealNumber(e.target.value)} />
        <label className="flex items-center gap-1">Hearing date <input type="date" className={field} value={hearingDate} onChange={(e) => setHearingDate(e.target.value)} /></label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={extended} onChange={(e) => setExtended(e.target.checked)} /> Extended appeal (health and social care)</label>
      </div>
      <input aria-label="Names to redact" className={`${field} w-full`} placeholder="Names to black out, separated by commas (for example a sibling)" value={redact} onChange={(e) => setRedact(e.target.value)} />
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void loadPreview()}>Preview</Button>
        <Button size="sm" disabled={busy || !preview || !appealNumber || !hearingDate} onClick={() => void download()}>Download PDF</Button>
      </div>
      {msg && <p role="status" className="text-rose-800">{msg}</p>}
      {preview && (
        <div className="space-y-2">
          <p>{preview.totalPages} pages. File name: {preview.filename}</p>
          <ul>
            {preview.parts.map((p) => (
              <li key={p.part} className={p.overLimit ? "text-rose-800" : ""}>
                {p.title}: {p.pages} pages{p.limit ? ` (limit ${p.limit})` : ""}{p.overLimit ? ". Over the limit: ask the Tribunal (form SEND7) or remove documents." : ""}
              </li>
            ))}
          </ul>
          <table className="w-full text-left text-xs">
            <thead><tr><th>Include</th><th>Page</th><th>Document</th><th>Author</th><th>Date</th></tr></thead>
            <tbody>
              {[...preview.documents, ...preview.leftOutByYou.map((d) => ({ ...d, firstPage: 0, author: "", date: null, part: 0, docType: "", pages: 0, uploaded: false }))].map((d) => (
                <tr key={d.key}>
                  <td><input type="checkbox" aria-label={`Include ${d.title}`} checked={!exclude.includes(d.key)} onChange={() => toggle(d.key)} /></td>
                  <td>{d.firstPage || "-"}</td>
                  <td>{d.title}{d.uploaded ? " (uploaded file)" : ""}</td>
                  <td>{d.author}</td>
                  <td>{d.date ? new Date(d.date).toLocaleDateString("en-GB") : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.excluded.length > 0 && (
            <div>
              <p className="font-medium">Left out</p>
              <ul className="pl-5">{preview.excluded.map((e) => <li key={e.key}>{e.title}: {e.reason}</li>)}</ul>
            </div>
          )}
          <ul className="list-disc pl-5 text-[var(--ink-muted)]">{preview.checks.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
