import { hasRecentAuth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";

/** J6: LA staff and whether each may amend plans. LA admins only, for their own LA. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "LA_ADMIN" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const staff = await prisma.user.findMany({
    where: { organisationId: user.organisationId, role: { in: ["LA_USER", "LA_ADMIN"] } },
    select: { id: true, name: true, email: true, role: true, planAmendAllowed: true, planDecideAllowed: true, accessRevokedAt: true },
  });
  return NextResponse.json({ staff });
}

/** Grant or withdraw: { userId, allowed: boolean, permission?: "amend" (default) | "decide" }. */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  if (user.role !== "LA_ADMIN" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (typeof b.allowed !== "boolean") throw new AuthzError("ALLOWED_REQUIRED", 400);
    const target = await prisma.user.findUnique({ where: { id: String(b.userId || "") } });
    if (!target || target.organisationId !== user.organisationId || !["LA_USER", "LA_ADMIN"].includes(target.role)) throw new AuthzError("NOT_FOUND", 404);
    const decide = b.permission === "decide";
    if (b.permission !== undefined && !["amend", "decide"].includes(b.permission)) throw new AuthzError("INVALID_PERMISSION", 400);
    await prisma.user.update({ where: { id: target.id }, data: decide ? { planDecideAllowed: b.allowed } : { planAmendAllowed: b.allowed } });
    const what = decide ? "DECIDE" : "AMEND";
    await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: `${what}_PERMISSION_${b.allowed ? "GRANTED" : "WITHDRAWN"}`, entityType: "User", entityId: target.id });
    return NextResponse.json({ ok: true });
  });
}
