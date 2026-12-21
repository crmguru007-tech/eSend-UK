import { NextResponse } from "next/server";
import { getSessionUser, reauthenticate } from "@/lib/auth";

/** Q11: prove identity again before a sensitive step. { password, mfaCode? } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const r = await reauthenticate(user.id, body.password, typeof body.mfaCode === "string" ? body.mfaCode : undefined, req.headers.get("x-forwarded-for") ?? undefined);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.error === "UNAUTHENTICATED" ? 401 : 400, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ ok: true });
}
