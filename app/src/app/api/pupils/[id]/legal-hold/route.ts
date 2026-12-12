import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { requirePupilAccess, withAuthz } from "@/lib/authz";
import { holdsFor, liftHold, placeHold } from "@/lib/case-hold";

/** P7: legal holds on a child's whole record. GET lists; POST { action: "place", kind, reason, reference? } or { action: "lift", id, reason }. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    return NextResponse.json(await holdsFor(user, pupil));
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const b = await req.json().catch(() => ({}));
    if (b.action === "lift") return NextResponse.json({ hold: await liftHold(user, pupil, String(b.id || ""), b.reason) });
    return NextResponse.json({ hold: await placeHold(user, pupil, b) });
  });
}
