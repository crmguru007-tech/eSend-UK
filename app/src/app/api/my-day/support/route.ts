import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { claimSessions, coverTodayFor, supportOptions, unclaimSession } from "@/lib/support-claims";

/** 360 feedback (video 1): today's sessions a TA can pick to support, and colleagues they could cover for. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => NextResponse.json(await supportOptions(user)));
}

/** { sessionIds: string[] } picks sessions; { coverFor: userId } starts cover for an absent colleague, today only. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (typeof b.coverFor === "string") return NextResponse.json(await coverTodayFor(user, b.coverFor));
    if (b.sessionIds !== undefined) return NextResponse.json({ picked: (await claimSessions(user, b.sessionIds)).length });
    throw new AuthzError("INVALID_REQUEST", 400);
  });
}

/** { sessionId } un-picks a session. */
export async function DELETE(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    return NextResponse.json(await unclaimSession(user, String(b.sessionId || "")));
  });
}
