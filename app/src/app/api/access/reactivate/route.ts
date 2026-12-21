import { NextResponse } from "next/server";
import { getSessionUser, hasRecentAuth } from "@/lib/auth";
import { withAuthz } from "@/lib/authz";
import { reactivateAccount } from "@/lib/governance";

/** Q10: an administrator turns a paused (dormant) account back on. { userId } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  return withAuthz(async () => {
    const { userId } = await req.json().catch(() => ({}));
    await reactivateAccount(user, String(userId || ""));
    return NextResponse.json({ ok: true });
  });
}
