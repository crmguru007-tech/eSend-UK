import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { isParentPool } from "@/lib/rbac";
import { handleComplaint, raiseComplaint } from "@/lib/governance";

/**
 * Q17: data protection complaints (Data (Use and Access) Act 2025 s103). Anyone can complain to the
 * school; the DPO acknowledges within 30 days and tells them the outcome. They can still go to the ICO.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const dpo = ["DPO", "HEADTEACHER"].includes(user.role) && user.organisationId;
  const rows = dpo ? await prisma.dataComplaint.findMany({ where: { tenantId: user.organisationId! } }) : await prisma.dataComplaint.findMany({ where: { raisedById: user.id } });
  return NextResponse.json({ complaints: rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()), isDpo: Boolean(dpo) });
}

/** { pupilId?, body } raises; { id, step: acknowledge | respond | close, outcome? } handles. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.id) {
      if (!["acknowledge", "respond", "close"].includes(b.step)) throw new AuthzError("INVALID_STEP", 400);
      return NextResponse.json({ complaint: await handleComplaint(user, String(b.id), b.step, typeof b.outcome === "string" ? b.outcome : undefined) });
    }
    const body = cleanText(b.body, 5000);
    if (!body) throw new AuthzError("BODY_REQUIRED", 400);
    let tenantId = user.organisationId;
    let pupilId: string | null = null;
    if (b.pupilId) {
      const pupil = await requirePupilAccess(user, String(b.pupilId), "read");
      tenantId = pupil.tenantId;
      pupilId = pupil.id;
    } else if (isParentPool(user.role)) {
      const link = await prisma.parentPupilLink.findFirst({ where: { parentUserId: user.id } });
      const pupil = link ? await prisma.pupil.findUnique({ where: { id: link.pupilId } }) : null;
      tenantId = pupil?.tenantId ?? null;
      pupilId = pupil?.id ?? null;
    }
    if (!tenantId) throw new AuthzError("NO_ORGANISATION", 400);
    return NextResponse.json({ complaint: await raiseComplaint(user, tenantId, pupilId, body) });
  });
}
