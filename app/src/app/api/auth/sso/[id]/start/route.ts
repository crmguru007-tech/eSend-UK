import { NextResponse } from "next/server";
import { startSso } from "@/lib/sso";

/** W1 step 1: send the browser to the organisation's identity provider. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  try {
    const out = await startSso(id, url.searchParams.get("next") ?? undefined);
    if ("error" in out) return NextResponse.redirect(new URL(`/login?ssoError=${out.error}`, url), 303);
    return NextResponse.redirect(out.url, 303);
  } catch {
    return NextResponse.redirect(new URL("/login?ssoError=SSO_PROVIDER_ERROR", url), 303);
  }
}
