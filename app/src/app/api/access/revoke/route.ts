import { NextResponse } from "next/server";
import { getSessionUser, hasRecentAuth, revokeAllSessions } from "@/lib/auth";
import { requireCanAdministerUser, withAuthz } from "@/lib/authz";
import { flagStaffLeaving } from "@/lib/accountability";

export async function POST(req: Request) {
  const actor = await getSessionUser();
  if (!actor) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(actor)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  return withAuthz(async () => {
    const { userId } = await req.json().catch(() => ({}));
    const target = await requireCanAdministerUser(actor, userId);
    await revokeAllSessions(target.id, actor.id, actor.role, actor.organisationId);
    // N7: anything they delivered is flagged for reassignment.
    await flagStaffLeaving(target.id, "Their access was ended");
    return NextResponse.json({ ok: true, immediate: true });
  });
}
