import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { COUNCIL_MODE_SETTING, councilMode, isCouncilMode } from "@/lib/council";

/** X5: each LA's mode (A native, B integrated, C off-platform). Platform administrators only. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SYSTEM_ADMIN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const las = await prisma.organisation.findMany({ where: { type: "LA" }, select: { id: true, name: true } });
  return NextResponse.json({ las: await Promise.all(las.map(async (l) => ({ ...l, mode: await councilMode(l.id) }))) });
}

/**
 * { laId, mode }. Request cases and their history stay where they are: they belong to the pupil, not to the
 * mode, so moving an LA from C to A or B carries its open requests across unchanged (SUB-11).
 */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SYSTEM_ADMIN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (!isCouncilMode(b.mode)) throw new AuthzError("INVALID_MODE", 400);
    const la = await prisma.organisation.findUnique({ where: { id: String(b.laId || "") } });
    if (!la || la.type !== "LA") throw new AuthzError("NOT_FOUND", 404);
    const before = await councilMode(la.id);
    await prisma.orgSetting.upsert({
      where: { organisationId_key: { organisationId: la.id, key: COUNCIL_MODE_SETTING } },
      create: { organisationId: la.id, key: COUNCIL_MODE_SETTING, value: b.mode, updatedById: user.id },
      update: { value: b.mode, updatedById: user.id },
    });
    await writeAudit({ tenantId: la.id, actorId: user.id, actorRole: user.role, action: "COUNCIL_MODE_CHANGED", entityType: "Organisation", entityId: la.id, before: { mode: before }, after: { mode: b.mode } });
    return NextResponse.json({ laId: la.id, mode: b.mode });
  });
}
