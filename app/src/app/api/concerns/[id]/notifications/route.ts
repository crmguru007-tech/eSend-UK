import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { withAuthz } from "@/lib/authz";
import { notificationsFor, recordNotification } from "@/lib/safeguarding-notifications";

/** 360 feedback (video 10): the safeguarding notification log for one concern (DSL, headteacher or Registered Care Manager). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => NextResponse.json(await notificationsFor(user, id)));
}

/** Record that a body was notified (date, reference) or that it was decided not to (reason). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    return NextResponse.json({ notification: await recordNotification(user, id, b) });
  });
}
