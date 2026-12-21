import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";

/**
 * 360 feedback (video 10): name (or remove) a social care provider's Registered Care Manager. Done by the
 * platform admin, or by an existing Registered Care Manager of the same provider. { manager: true | false }
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const id = (await ctx.params).id;
    const target = typeof id === "string" && id ? await prisma.user.findUnique({ where: { id }, include: { organisation: true } }) : null;
    if (!target || target.organisation?.type !== "SOCIAL_CARE") throw new AuthzError("NOT_FOUND", 404);
    const me = await prisma.user.findUnique({ where: { id: user.id }, select: { registeredCareManager: true } });
    const allowed = user.role === "SYSTEM_ADMIN" || (me?.registeredCareManager === true && user.organisationId === target.organisationId);
    if (!allowed) throw new AuthzError("FORBIDDEN", 403);
    const b = await req.json().catch(() => ({}));
    if (typeof b.manager !== "boolean") throw new AuthzError("INVALID_REQUEST", 400);
    await prisma.user.update({ where: { id: target.id }, data: { registeredCareManager: b.manager } });
    await writeAudit({ tenantId: target.organisationId, actorId: user.id, actorRole: user.role, action: b.manager ? "CARE_MANAGER_NAMED" : "CARE_MANAGER_REMOVED", entityType: "User", entityId: target.id });
    return NextResponse.json({ manager: b.manager });
  });
}
