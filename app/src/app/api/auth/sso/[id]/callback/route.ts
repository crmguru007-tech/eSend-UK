import { NextResponse } from "next/server";
import { sessionCookieOptions } from "@/lib/auth";
import { finishSso } from "@/lib/sso";

/** W1 step 2: the identity provider sends the browser back here with a code. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?ssoError=${encodeURIComponent(code)}`, url), 303);
  if (url.searchParams.get("error")) return fail("SSO_PROVIDER_ERROR");
  try {
    const out = await finishSso({
      providerId: id,
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      ip: req.headers.get("x-forwarded-for") ?? undefined,
    });
    if ("error" in out) return fail(out.error);
    if (out.kind === "mfa") {
      // The ticket goes in the fragment so it never reaches server logs or a Referer header.
      return NextResponse.redirect(new URL(`/login?sso=mfa&next=${encodeURIComponent(out.next)}#ssoTicket=${out.ticket}`, url), 303);
    }
    const res = NextResponse.redirect(new URL(out.next, url), 303);
    res.cookies.set(sessionCookieOptions(out.token, out.expiresAt));
    return res;
  } catch {
    return fail("SSO_PROVIDER_ERROR");
  }
}
