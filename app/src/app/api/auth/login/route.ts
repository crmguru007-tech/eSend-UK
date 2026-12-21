import { NextResponse } from "next/server";
import { login, sessionCookieOptions } from "@/lib/auth";
import { completeSsoMfa } from "@/lib/sso";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  // W1: after single sign-on, eSEND's own authenticator code finishes the sign-in.
  if (typeof body.ssoTicket === "string") {
    const out = await completeSsoMfa(body.ssoTicket, typeof body.mfaCode === "string" ? body.mfaCode : undefined, req.headers.get("x-forwarded-for") ?? undefined);
    if ("error" in out) return NextResponse.json({ error: out.error }, { status: 401, headers: { "Cache-Control": "no-store" } });
    const res = NextResponse.json({ user: out.user, next: out.next });
    res.cookies.set(sessionCookieOptions(out.token, out.expiresAt));
    return res;
  }
  const result = await login(body.email, body.password, {
    mfaCode: typeof body.mfaCode === "string" ? body.mfaCode : undefined,
    ip: req.headers.get("x-forwarded-for") ?? undefined,
  });
  if (result.error) {
    return NextResponse.json({ error: result.error }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const res = NextResponse.json({ user: result.user });
  res.cookies.set(sessionCookieOptions(result.token, result.expiresAt));
  return res;
}
