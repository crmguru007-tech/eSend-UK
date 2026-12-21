"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, Input, Label } from "@/components/ui/primitives";

/** Q11: confirm identity before a download, then carry on to it. */
function ReauthForm() {
  const params = useSearchParams();
  const raw = params.get("next") || "/app";
  // Only this site's own pages and downloads.
  const next = /^\/(api|app)\//.test(raw) && !raw.startsWith("//") ? raw : "/app";
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch("/api/auth/reauth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, mfaCode: code || undefined }) });
    if (r.status === 401) return void (window.location.href = "/login?reason=session_expired");
    if (!r.ok) return setErr("That did not match. Please try again.");
    window.location.href = next;
  }
  return (
    <main className="mx-auto mt-16 max-w-sm space-y-4 p-4">
      <h1 className="font-display text-2xl font-semibold">Confirm it is you</h1>
      <p className="text-sm text-[var(--ink-muted)]">This download contains sensitive records, so please enter your password again. Leave the code empty if you do not use an authenticator.</p>
      <form className="space-y-3" onSubmit={(e) => void submit(e)}>
        <div>
          <Label htmlFor="pw">Password</Label>
          <Input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </div>
        <div>
          <Label htmlFor="code">Authenticator code</Label>
          <Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        {err && <p className="text-sm text-red-700">{err}</p>}
        <Button type="submit" disabled={!password}>
          Continue
        </Button>
      </form>
    </main>
  );
}

export default function ReauthPage() {
  return (
    <Suspense>
      <ReauthForm />
    </Suspense>
  );
}
