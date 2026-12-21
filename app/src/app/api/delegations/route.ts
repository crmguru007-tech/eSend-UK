import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { createDelegation, delegationsFor, endDelegation } from "@/lib/multi-agency";

/** U11: delegation within a service. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => NextResponse.json(await delegationsFor(user)));
}

/** { toUserId, startsAt, endsAt, reason } | { endId } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.endId) {
      await endDelegation(user, String(b.endId));
      return NextResponse.json({ ok: true });
    }
    if (!b.toUserId) throw new AuthzError("PERSON_REQUIRED", 400);
    const row = await createDelegation(user, String(b.toUserId), new Date(b.startsAt || Date.now()), new Date(String(b.endsAt || "")), cleanText(b.reason, 500) ?? "");
    return NextResponse.json({ delegation: row });
  });
}
