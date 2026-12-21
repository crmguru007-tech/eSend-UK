"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, Input, Label } from "@/components/ui/primitives";
import { homeForRole } from "@/lib/nav";

/** Demo account picker only renders when NEXT_PUBLIC_DEMO_MODE=true (never in a real deployment). */
const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

const ERROR_TEXT: Record<string, string> = {
  // One message for every failure before the password is proven, so it never shows whether an account exists.
  INVALID_CREDENTIALS:
    "Email or password not recognised. If you were invited, use the link in your invite email first. After 5 wrong attempts, sign-in is paused for 15 minutes.",
  MFA_INVALID: "That code is not valid. Check your authenticator app and try again.",
  MFA_NOT_SET_UP:
    "Two-step verification is not set up for this account yet. Use your invite or set-up link, or ask your school admin for a new one.",
  ACCESS_REVOKED: "Access to this account has been revoked.",
  ACCESS_EXPIRED: "Access to this account has expired.",
  ACCOUNT_SUSPENDED: "This account was paused because it was not used for 90 days. Ask your school or council administrator to turn it back on.",
  // W1: single sign-on.
  SSO_NO_ACCOUNT:
    "Your organisation account is not linked to an eSEND account. Ask your school or council administrator to invite you with that email address.",
  SSO_TENANT_NOT_ALLOWED: "That organisation account cannot be used to sign in to eSEND.",
  SSO_STATE_INVALID: "That sign-in took too long or was already used. Please start again.",
  SSO_TOKEN_INVALID: "Your organisation's sign-in could not be checked. Please try again.",
  SSO_PROVIDER_ERROR: "Your organisation's sign-in did not finish. Please try again.",
  SSO_UNKNOWN_PROVIDER: "That sign-in option is not available.",
};

const DEMO_ACCOUNTS = [
  { email: "senco@school.test", role: "SENCO", mfa: true },
  { email: "ta@school.test", role: "TA", mfa: true },
  { email: "teacher@school.test", role: "TEACHER", mfa: true },
  { email: "admin@school.test", role: "SCHOOL_ADMIN", mfa: true },
  { email: "head@school.test", role: "HEADTEACHER", mfa: true },
  { email: "dsl@school.test", role: "TEACHER (DSL)", mfa: true },
  { email: "slt@school.test", role: "TEACHER (SLT lead for SEND)", mfa: true },
  { email: "la@council.test", role: "LA_USER", mfa: true },
  { email: "laadmin@council.test", role: "LA_ADMIN", mfa: true },
  { email: "parent@home.test", role: "PARENT", mfa: false },
  { email: "dpo@school.test", role: "DPO", mfa: true },
  { email: "sysadmin@esend.test", role: "SYSTEM_ADMIN", mfa: true },
] as const;

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [needsMfa, setNeedsMfa] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const expired = params.get("reason") === "session_expired";
  const nextParam = params.get("next");
  const [ssoTicket, setSsoTicket] = useState("");
  const [providers, setProviders] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    // W1: the ticket arrives in the address fragment after the organisation's sign-in; take it out of the bar.
    const m = window.location.hash.match(/ssoTicket=([A-Za-z0-9_-]+)/);
    if (m) {
      setSsoTicket(m[1]);
      setNeedsMfa(true);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    const ssoError = params.get("ssoError");
    if (ssoError) setError(ERROR_TEXT[ssoError] || "Sign-in did not finish. Please try again.");
    fetch("/api/auth/sso/providers")
      .then((r) => (r.ok ? r.json() : { providers: [] }))
      .then((d) => setProviders(Array.isArray(d.providers) ? d.providers : []))
      .catch(() => setProviders([]));
  }, [params]);

  function pickAccount(acc: (typeof DEMO_ACCOUNTS)[number]) {
    setEmail(acc.email);
    setPassword("");
    setNeedsMfa(false);
    setMfaCode("");
    setError("");
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(
          ssoTicket ? { ssoTicket, mfaCode } : { email, password, mfaCode: needsMfa ? mfaCode : undefined }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === "MFA_REQUIRED") {
          setNeedsMfa(true);
          return;
        }
        if (data.error === "SSO_STATE_INVALID") {
          setSsoTicket("");
          setNeedsMfa(false);
        }
        if (data.error === "INVALID_CREDENTIALS" || data.error === "MFA_NOT_SET_UP") setNeedsMfa(false);
        setMfaCode("");
        setError(ERROR_TEXT[data.error] || data.error || "Login failed");
        return;
      }
      const roleHome = homeForRole(data.user.role);
      const dest =
        nextParam && nextParam.startsWith("/app")
          ? nextParam
          : roleHome;
      // Parent forced away from school ops next= if present
      const finalDest =
        (data.user.role === "PARENT" || data.user.role === "PUPIL") && nextParam?.includes("/app/") && !nextParam.includes("/parent")
          ? roleHome
          : dest;
      router.push(finalDest);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(15,118,110,0.2),transparent_40%),radial-gradient(circle_at_80%_80%,rgba(14,116,144,0.14),transparent_45%)]" />
      <div className={`relative grid w-full overflow-hidden rounded-[28px] border border-white/50 bg-white/70 shadow-lift backdrop-blur-md ${DEMO_MODE ? "max-w-5xl lg:grid-cols-[1.05fr_0.95fr]" : "max-w-md"}`}>
        {DEMO_MODE && (
        <section className="border-b border-[var(--line)] bg-[var(--sidebar)] p-8 text-white lg:border-b-0 lg:border-r lg:border-white/10">
          <Link href="/" className="font-display text-2xl font-semibold tracking-tight">
            eSEND
          </Link>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-white/65">
            Choose a demo role. Each account sees only the modules it is allowed to operate.
          </p>
          <ul className="mt-6 max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
            {DEMO_ACCOUNTS.map((acc) => (
              <li key={acc.email}>
                <button
                  type="button"
                  onClick={() => pickAccount(acc)}
                  className={`w-full rounded-xl px-3 py-2.5 text-left text-sm transition ${
                    email === acc.email ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/8 hover:text-white"
                  }`}
                >
                  <span className="block font-medium">{acc.role.replaceAll("_", " ")}</span>
                  <span className="block text-xs opacity-70">{acc.email}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        )}

        <section className="p-8 sm:p-10">
          <p className="font-display text-2xl font-semibold text-[var(--ink)]">Sign in</p>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            {needsMfa ? "Enter the 6-digit code from your authenticator app." : "Sign in with your eSEND account."}
          </p>
          {expired && (
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Your session expired. Please sign in again.
            </p>
          )}
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            {!ssoTicket && (
            <>
            <div>
              <Label htmlFor="email">Email</Label>
              <Input id="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            </>
            )}
            {needsMfa && (
              <div>
                <Label htmlFor="mfa">Authenticator code</Label>
                <Input
                  id="mfa"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                />
              </div>
            )}
            {error && <p className="text-sm text-rose-800">{error}</p>}
            <Button className="w-full" size="lg" type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Continue"}
            </Button>
          </form>
          {providers.length > 0 && !ssoTicket && (
            <div className="mt-6 border-t border-[var(--line)] pt-4">
              <p className="text-xs text-[var(--ink-muted)]">Or use your school or council account</p>
              <ul className="mt-2 space-y-2">
                {providers.map((p) => (
                  <li key={p.id}>
                    <a
                      className="block w-full rounded-xl border border-[var(--line)] px-3 py-2.5 text-center text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted,#f4f4f5)]"
                      href={`/api/auth/sso/${encodeURIComponent(p.id)}/start${nextParam && nextParam.startsWith("/app") ? `?next=${encodeURIComponent(nextParam)}` : ""}`}
                    >
                      {p.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-4 flex gap-3 text-xs text-[var(--ink-muted)]">
            <a className="underline" href="/privacy">How we use information</a>
            <a className="underline" href="/accessibility">Accessibility</a>
            <a className="underline" href="/policies">Policies and company information</a>
          </p>
        </section>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center text-sm text-[var(--ink-muted)]">Loading…</main>}>
      <LoginForm />
    </Suspense>
  );
}
