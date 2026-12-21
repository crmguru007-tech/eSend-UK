import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { councilFor } from "@/lib/council";

/**
 * O8: the LA records whether the plan will be maintained, amended or ceased after a review.
 * Body: { decision: MAINTAIN|AMEND|CEASE, note?, letterDate? }.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    if (typeof body !== "object" || !body) throw new AuthzError("INVALID_REQUEST", 400);
    const row = await prisma.reviewPack.findUnique({ where: { id: String(id) } });
    if (!row) throw new AuthzError("NOT_FOUND", 404);
    // X1: through the council gateway of the pupil's LA (native screens, or refused for B and C).
    const pack = await (await councilFor(row.pupilId)).reviewDecision(user, row.id, body);
    return NextResponse.json({ pack });
  });
}
