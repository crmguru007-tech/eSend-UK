"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Button, Input, Label } from "@/components/ui/primitives";

/**
 * T22 and U2: the page behind a secure link, for someone without an account. They ask for a one-time code
 * by email, enter it, then upload the document asked for or write their advice.
 */
type Section = { id: string; text: string; required?: boolean };
type Task =
  | { kind: "DOCUMENT"; document: string; message: string | null; dueBy: string | null; child: string | null }
  | {
      kind: "ADVICE";
      label: string;
      status: string;
      dueBy: string;
      changeRequestNote: string | null;
      sections: Section[];
      child: { name: string; dateOfBirth: string; yearGroup: string | null } | null;
      aboutMe: string | null;
      lastVersion: { version: number; sectionsJson: Record<string, string> } | null;
    };
type Info = { purpose: "DOCUMENT" | "ADVICE"; name: string; expiresAt: string; verified: boolean; task: Task | null };

const ERRORS: Record<string, string> = {
  INVALID_OR_EXPIRED: "This link has expired, has been used, or was cancelled. Ask the person who sent it for a new one.",
  WAIT_A_MINUTE: "A code was sent less than a minute ago. Check your email, or wait a minute and ask again.",
  CODE_EXPIRED: "That code has expired. Ask for a new one.",
  WRONG_CODE: "That code is not right. Check the newest email.",
  TOO_MANY_ATTEMPTS: "Too many wrong codes. Ask for a new code.",
  CODE_REQUIRED: "Your session has ended. Ask for a new code.",
  INCOMPLETE: "Some needed sections are empty.",
  ADVICE_LOCKED: "This advice has already been submitted.",
  NO_LONGER_OPEN: "This request is no longer open.",
  FILE_REQUIRED: "Choose a file to upload.",
  INVALID_REPORT_DATE: "The report date cannot be in the future.",
};
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");

function SecureTask() {
  const token = useSearchParams().get("token") || "";
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(`/api/secure?token=${encodeURIComponent(token)}`, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setError(ERRORS[j.error] ?? ERRORS.INVALID_OR_EXPIRED);
    else setInfo(j);
  }, [token]);
  useEffect(() => {
    if (!token) setError(ERRORS.INVALID_OR_EXPIRED);
    else void load();
  }, [token, load]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    const r = await fetch("/api/secure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) setError(ERRORS[j.error] ?? `Something went wrong (${j.error ?? r.status}).`);
    return r.ok ? j : null;
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-2xl space-y-4 rounded-[28px] border border-white/50 bg-white/70 p-8 text-sm shadow-lift backdrop-blur-md">
        <p className="font-display text-2xl font-semibold text-[var(--ink)]">eSEND secure link</p>
        {error && <p className="text-rose-800" role="alert">{error}</p>}
        {done && <p role="status">{done}</p>}
        {info && !info.verified && !done && (
          <div className="space-y-3">
            <p>
              Hello {info.name}. You have been asked {info.purpose === "DOCUMENT" ? "to send a document" : "for advice for an EHC needs assessment"}. This link works until {day(info.expiresAt)}.
            </p>
            <p>To keep the child&apos;s information safe, we email you a 6-digit code first.</p>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void post({ action: "code" }).then((j) => j && setNote(`We have emailed a code to ${j.sentTo}. It lasts 10 minutes.`))}
            >
              Email me a code
            </Button>
            {note && <p className="text-[var(--ink-muted)]">{note}</p>}
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void post({ action: "verify", code }).then((j) => j && load());
              }}
            >
              <Label htmlFor="code">Code</Label>
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
              <Button type="submit" disabled={busy || code.length !== 6}>
                Continue
              </Button>
            </form>
          </div>
        )}
        {info?.task?.kind === "DOCUMENT" && !done && <UploadDocument token={token} task={info.task} onDone={(m) => setDone(m)} onError={setError} />}
        {info?.task?.kind === "ADVICE" && !done && <WriteAdvice task={info.task} post={post} onDone={(m) => setDone(m)} />}
      </div>
    </main>
  );
}

function UploadDocument({ token, task, onDone, onError }: { token: string; task: Extract<Task, { kind: "DOCUMENT" }>; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [author, setAuthor] = useState("");
  const [reportDate, setReportDate] = useState("");
  const [thirdParty, setThirdParty] = useState(false);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!file) return;
    setBusy(true);
    const form = new FormData();
    form.set("token", token);
    form.set("file", file);
    if (author) form.set("authorName", author);
    if (reportDate) form.set("reportDate", reportDate);
    form.set("thirdParty", String(thirdParty));
    const r = await fetch("/api/secure", { method: "POST", body: form });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) onDone("Thank you. The document has been sent securely. You can close this page; the link no longer works.");
    else onError(ERRORS[j.error] ?? `Could not upload it (${j.error ?? r.status}).`);
  }
  return (
    <div className="space-y-3">
      <p>
        Please upload: <strong>{task.document}</strong>
        {task.child ? ` for ${task.child}` : ""}.{task.dueBy ? ` It is wanted by ${day(task.dueBy)}.` : ""}
      </p>
      {task.message && <p className="rounded-md bg-white p-2">{task.message}</p>}
      <input type="file" accept=".pdf,.docx,.jpg,.jpeg,.png" aria-label="Document" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <Label htmlFor="author">Written by (optional)</Label>
      <Input id="author" value={author} onChange={(e) => setAuthor(e.target.value)} />
      <Label htmlFor="rd">Date of the document (optional)</Label>
      <Input id="rd" type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={thirdParty} onChange={(e) => setThirdParty(e.target.checked)} /> It contains information about other people
      </label>
      <Button disabled={!file || busy} onClick={() => void send()}>
        Upload securely
      </Button>
    </div>
  );
}

function WriteAdvice({ task, post, onDone }: { task: Extract<Task, { kind: "ADVICE" }>; post: (b: Record<string, unknown>) => Promise<Record<string, unknown> | null>; onDone: (m: string) => void }) {
  const [sections, setSections] = useState<Record<string, string>>(task.lastVersion?.sectionsJson ?? {});
  const [confirm, setConfirm] = useState(false);
  const open = task.status === "REQUESTED" || task.status === "CHANGES_REQUESTED";
  return (
    <div className="space-y-3">
      <p>
        <strong>{task.label}</strong>
        {task.child ? ` for ${task.child.name}, born ${day(task.child.dateOfBirth)}${task.child.yearGroup ? `, ${task.child.yearGroup}` : ""}` : ""}. Due by {day(task.dueBy)}.
      </p>
      {task.changeRequestNote && open && <p className="rounded-md bg-white p-2">Changes asked for: {task.changeRequestNote}</p>}
      {task.aboutMe && (
        <details>
          <summary className="cursor-pointer underline">About the child, in their own words</summary>
          <p className="mt-1 whitespace-pre-wrap">{task.aboutMe}</p>
        </details>
      )}
      {!open && <p>Your advice has been submitted. Thank you.</p>}
      {open && (
        <>
          {task.sections.map((s) => (
            <label key={s.id} className="block">
              {s.text}
              {s.required ? " (needed)" : ""}
              <textarea className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1" rows={4} value={sections[s.id] ?? ""} onChange={(e) => setSections({ ...sections, [s.id]: e.target.value })} />
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> This is my professional advice. Once submitted it is locked.
          </label>
          <Button disabled={!confirm} onClick={() => void post({ action: "advice", sections }).then((j) => j && onDone("Thank you. Your advice has been submitted and locked. If changes are asked for, you will get a new link."))}>
            Submit advice
          </Button>
        </>
      )}
    </div>
  );
}

export default function SecurePage() {
  return (
    <Suspense fallback={null}>
      <SecureTask />
    </Suspense>
  );
}
