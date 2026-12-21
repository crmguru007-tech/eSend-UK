import { NextResponse } from "next/server";
import { deprovision } from "@/lib/sso";

/**
 * W1 leaver feed. The organisation's HR or identity system posts { "email": "...", "active": false } with
 * "Authorization: Bearer <token>" (the organisation's token in SSO_DEPROVISION_TOKENS). Access stops at once.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const out = await deprovision(req.headers.get("authorization"), body ?? {}, req.headers.get("x-forwarded-for") ?? undefined);
  return NextResponse.json(out.error ? { error: out.error } : { ok: true }, { status: out.status });
}
