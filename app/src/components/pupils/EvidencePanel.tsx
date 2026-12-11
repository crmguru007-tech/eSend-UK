"use client";

import { useCallback, useEffect, useState } from "react";
import type { PlanLink } from "./MediaPanel";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { DOC_TYPES, NEED_AREAS, NEED_LABELS } from "@/lib/documents";

type Evidence = {
  id: string;
  filename: string;
  createdAt: string;
  docType: string | null;
  authorName: string | null;
  reportDate: string | null;
  needArea: string | null;
  thirdParty: boolean;
  awaitingThirdPartyReview: boolean;
  possiblyOutOfDate: boolean;
};
type DocRequest = { id: string; recipientName: string; recipientEmail: string; docLabel: string; status: string; dueBy: string | null; createdAt: string; receivedAt: string | null };

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const DOC_OPTIONS = Object.entries(DOC_TYPES).filter(([k]) => k !== "LA_LETTER");

/**
 * T21 and T22: typed evidence for the request and advice, and asking someone without an account for a
 * document by a secure link. Third-party reports stay with the uploader and the council until reviewed.
 */
export function EvidencePanel({ pupilId, canAdd, isLa, links = [] }: { pupilId: string; canAdd: boolean; isLa: boolean; links?: PlanLink[] }) {
  const [files, setFiles] = useState<Evidence[]>([]);
  const [asks, setAsks] = useState<DocRequest[]>([]);
  const [canAsk, setCanAsk] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([fetch(`/api/attachments?pupilId=${pupilId}&kind=EVIDENCE`), fetch(`/api/document-requests?pupilId=${pupilId}`)]);
    if (a.ok) setFiles((await a.json()).attachments);
    if (b.ok) {
      const j = await b.json();
      setAsks(j.requests);
      setCanAsk(j.canAsk);
    }
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function review(id: string) {
    const r = await fetch(`/api/attachments/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reviewThirdParty" }) });
    setMsg(r.ok ? "Marked as reviewed. Others with access can now see it." : "Could not mark it reviewed.");
    void load();
  }
  async function cancel(id: string) {
    const r = await fetch("/api/document-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", id }) });
    setMsg(r.ok ? "Request cancelled. The link no longer works." : "Could not cancel it.");
    void load();
  }

  if (!files.length && !canAdd && !canAsk) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Reports and evidence</h2>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {files.length > 0 && (
        <Card className="p-4 text-sm">
          <ul className="space-y-2">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <a className="underline" href={`/api/attachments/${f.id}`}>{DOC_TYPES[f.docType ?? ""]?.label ?? f.filename}</a>
                  <span className="text-[var(--ink-muted)]">
                    {" "}
                    {f.authorName ? `by ${f.authorName}, ` : ""}
                    {f.reportDate ? `dated ${day(f.reportDate)}` : `added ${day(f.createdAt)}`}
                    {f.needArea ? `, ${NEED_LABELS[f.needArea as keyof typeof NEED_LABELS] ?? f.needArea}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {f.possiblyOutOfDate && <Badge tone="warn">Over 12 months old</Badge>}
                  {f.awaitingThirdPartyReview && <Badge tone="neutral">Third-party: awaiting review</Badge>}
                  {f.awaitingThirdPartyReview && isLa && (
                    <Button size="sm" variant="secondary" onClick={() => void review(f.id)}>
                      Mark reviewed
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {canAdd && <AddEvidence pupilId={pupilId} links={links} onDone={(m) => { setMsg(m); void load(); }} />}
      {canAsk && (
        <Card className="space-y-2 p-4 text-sm">
          <h3 className="font-medium">Ask for a document</h3>
          <p className="text-[var(--ink-muted)]">The person gets an email with a link that lasts 14 days. They enter a code we email them, then upload the document. They do not need an account.</p>
          {asks.length > 0 && (
            <ul className="space-y-1">
              {asks.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {a.docLabel} from {a.recipientName} ({a.recipientEmail}), asked {day(a.createdAt)}
                    {a.dueBy ? `, wanted by ${day(a.dueBy)}` : ""}
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge tone={a.status === "RECEIVED" ? "ok" : a.status === "OVERDUE" ? "warn" : "neutral"}>{a.status === "RECEIVED" ? `Received ${day(a.receivedAt)}` : a.status.charAt(0) + a.status.slice(1).toLowerCase()}</Badge>
                    {(a.status === "OPEN" || a.status === "OVERDUE") && (
                      <Button size="sm" variant="ghost" onClick={() => void cancel(a.id)}>
                        Cancel
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <AskForm pupilId={pupilId} onDone={(m) => { setMsg(m); void load(); }} />
        </Card>
      )}
    </section>
  );
}

function AddEvidence({ pupilId, onDone, links }: { pupilId: string; onDone: (m: string) => void; links: PlanLink[] }) {
  const [linkId, setLinkId] = useState("");
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ docType: "", authorName: "", reportDate: "", needArea: "", thirdParty: false });
  if (!open)
    return (
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Add a report or evidence
      </Button>
    );
  async function save() {
    if (!file) return;
    const form = new FormData();
    form.set("kind", "EVIDENCE");
    form.set("pupilId", pupilId);
    form.set("file", file);
    for (const [k, v] of Object.entries(f)) if (v !== "" && v !== false) form.set(k, String(v));
    const l = links.find((x) => x.id === linkId);
    if (l) form.set(l.kind === "outcome" ? "outcomeIds" : "provisionIds", l.id);
    const r = await fetch("/api/attachments", { method: "POST", body: form });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      setOpen(false);
      setFile(null);
      setF({ docType: "", authorName: "", reportDate: "", needArea: "", thirdParty: false });
    }
    onDone(r.ok ? (j.attachment?.possiblyOutOfDate ? "Added. It is over 12 months old, so it may be out of date; the council may still accept it." : "Added.") : `Could not add it (${j.error ?? r.status}).`);
  }
  return (
    <Card className="space-y-2 p-4 text-sm">
      <input type="file" accept=".pdf,.docx,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="File" />
      <select className={field} value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })} aria-label="What it is">
        <option value="">What is it? (needed)</option>
        {DOC_OPTIONS.map(([k, v]) => (
          <option key={k} value={k}>
            {v.label}
          </option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <label>
          Written by
          <input className={field} value={f.authorName} onChange={(e) => setF({ ...f, authorName: e.target.value })} />
        </label>
        <label>
          Date of the report
          <input type="date" className={field} value={f.reportDate} onChange={(e) => setF({ ...f, reportDate: e.target.value })} />
        </label>
      </div>
{links.length > 0 && (
            <select className="rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm" value={linkId} onChange={(e) => setLinkId(e.target.value)} aria-label="Linked to">
              <option value="">Not linked to the plan</option>
              {links.map((l) => (
                <option key={l.id} value={l.id}>
                  Shows progress on {l.label}
                </option>
              ))}
            </select>
          )}
      <select className={field} value={f.needArea} onChange={(e) => setF({ ...f, needArea: e.target.value })} aria-label="Area of need">
        <option value="">Area of need (optional)</option>
        {NEED_AREAS.map((n) => (
          <option key={n} value={n}>
            {NEED_LABELS[n]}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={f.thirdParty} onChange={(e) => setF({ ...f, thirdParty: e.target.checked })} />
        It contains information about other people (only you and the council see it until the council reviews it)
      </label>
      <div className="flex gap-2">
        <Button size="sm" disabled={!file || !f.docType} onClick={() => void save()}>
          Upload
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

function AskForm({ pupilId, onDone }: { pupilId: string; onDone: (m: string) => void }) {
  const [f, setF] = useState({ recipientName: "", recipientEmail: "", docType: "", message: "", dueBy: "" });
  async function ask() {
    const r = await fetch("/api/document-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ask", pupilId, ...f, dueBy: f.dueBy || undefined }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) setF({ recipientName: "", recipientEmail: "", docType: "", message: "", dueBy: "" });
    onDone(r.ok ? `A secure link has been emailed to ${f.recipientEmail}.` : `Could not send it (${j.error ?? r.status}).`);
  }
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <input className={field} placeholder="Their name" aria-label="Their name" value={f.recipientName} onChange={(e) => setF({ ...f, recipientName: e.target.value })} />
        <input className={field} type="email" placeholder="Their work email" aria-label="Their email" value={f.recipientEmail} onChange={(e) => setF({ ...f, recipientEmail: e.target.value })} />
      </div>
      <select className={field} value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })} aria-label="Document wanted">
        <option value="">Which document?</option>
        {DOC_OPTIONS.map(([k, v]) => (
          <option key={k} value={k}>
            {v.label}
          </option>
        ))}
      </select>
      <textarea className={field} rows={2} placeholder="A short note (no personal details beyond what they need)" aria-label="Note" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
      <label className="block">
        Wanted by (optional)
        <input type="date" className={field} value={f.dueBy} onChange={(e) => setF({ ...f, dueBy: e.target.value })} />
      </label>
      <Button size="sm" variant="secondary" disabled={!f.recipientName || !f.recipientEmail || !f.docType} onClick={() => void ask()}>
        Send the secure link
      </Button>
    </div>
  );
}
