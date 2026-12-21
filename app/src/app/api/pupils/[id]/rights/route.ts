import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { RIGHTS_ALERT_DAYS, RightsError, compulsorySchoolAgeEnd, decideRights } from "@/lib/rights";

/** A9: when rights transfer is due, and what was decided. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const due = compulsorySchoolAgeEnd(pupil.dateOfBirth);
    const links = ["SENCO", "HEADTEACHER"].includes(user.role)
      ? await prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id }, include: { parentUser: { select: { id: true, name: true, role: true } } } })
      : [];
    return NextResponse.json({
      dueOn: due.toISOString().slice(0, 10),
      decisionOpen: due.getTime() - RIGHTS_ALERT_DAYS * 86_400_000 <= Date.now(),
      holder: pupil.rightsHolder ?? "PARENT",
      decidedAt: pupil.rightsDecidedAt,
      family: links.map((l) => ({ userId: l.parentUserId, name: (l as unknown as { parentUser?: { name: string } }).parentUser?.name ?? "", label: l.label, access: l.access, rightsHolder: l.rightsHolder })),
    });
  });
}

/** Record the decision (SENCo or headteacher at the home school). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, id, "home");
    const b = await req.json().catch(() => ({}));
    if (b.holder !== "YOUNG_PERSON" && b.holder !== "REPRESENTATIVE") throw new AuthzError("INVALID_HOLDER", 400);
    try {
      return NextResponse.json(await decideRights(user, pupil.id, b));
    } catch (e) {
      if (e instanceof RightsError) throw new AuthzError(e.code, e.status);
      throw e;
    }
  });
}
