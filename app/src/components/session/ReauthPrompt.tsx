"use client";

import { useEffect, useRef, useState } from "react";

type Waiter = (ok: boolean) => void;

/**
 * Q11: when the server answers REAUTH_REQUIRED, ask for the password (and authenticator code) once,
 * then repeat the request. Covers every screen without changing each one.
 */
export function ReauthPrompt({ mfa }: { mfa: boolean }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const waiters = useRef<Waiter[]>([]);
  const original = useRef<typeof fetch | null>(null);

  useEffect(() => {
    if (original.current) return;
    const base = window.fetch.bind(window);
    original.current = base;
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await base(input, init);
      if (res.status !== 401) return res;
      const body = await res.clone().json().catch(() => null);
      if (body?.error !== "REAUTH_REQUIRED") return res;
      const ok = await new Promise<boolean>((resolve) => {
        waiters.current.push(resolve);
        setOpen(true);
      });
      return ok ? base(input, init) : res;
    };
    return () => {
      if (original.current) window.fetch = original.current;
      original.current = null;
    };
  }, []);

  function finish(ok: boolean) {
    const list = waiters.current;
    waiters.current = [];
    list.forEach((w) => w(ok));
    setOpen(false);
    setPassword("");
    setCode("");
    setErr(null);
  }

  async function confirm() {
    const res = await original.current!("/api/auth/reauth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, mfaCode: code || undefined }),
    });
    if (res.ok) return finish(true);
    setErr("That did not match. Please try again.");
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="reauth-title">
      <form
        className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 text-sm shadow-xl"
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <h2 id="reauth-title" className="text-lg font-semibold">
          Confirm it is you
        </h2>
        <p className="text-[var(--ink-muted)]">This step shares or changes sensitive records, so please enter your password again.</p>
        <input type="password" autoComplete="current-password" className="w-full rounded-md border border-[var(--line)] px-2 py-2" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        {mfa && <input inputMode="numeric" autoComplete="one-time-code" className="w-full rounded-md border border-[var(--line)] px-2 py-2" placeholder="Authenticator code" value={code} onChange={(e) => setCode(e.target.value)} />}
        {err && <p className="text-red-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="rounded-lg px-3 py-2 underline" onClick={() => finish(false)}>
            Cancel
          </button>
          <button type="submit" className="rounded-lg bg-[var(--accent)] px-3 py-2 font-medium text-white" disabled={!password || (mfa && !code)}>
            Confirm
          </button>
        </div>
      </form>
    </div>
  );
}
