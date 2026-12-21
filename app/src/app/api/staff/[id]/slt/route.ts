import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";

const SCHOOL_STAFF = ["SENCO", "HEADTEACHER", "TEACHER", "TA", "SCHOOL_ADMIN", "DPO"];

/**
 * 360 feedback (videos 4 and 7): the headteacher names the member of the senior leadership team who manages
 * the SEND department. Overdue and escalated actions go to them and the SENCo first, and reach the headteacher
 * only if the SLT lead does not act on them. { slt: true | false }
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "HEADTEACHER" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const id = (await ctx.params).id;
    const target = typeof id === "string" && id ? await prisma.user.findUnique({ where: { id } }) : null;
    if (!target || target.organisationId !== user.organisationId || !SCHOOL_STAFF.includes(target.role)) throw new AuthzError("NOT_FOUND", 404);
    const b = await req.json().catch(() => ({}));
    if (typeof b.slt !== "boolean") throw new AuthzError("INVALID_REQUEST", 400);
    if (b.slt && target.accessRevokedAt) throw new AuthzError("ACCESS_ENDED", 400);
    await prisma.user.update({ where: { id: target.id }, data: { sltSendLead: b.slt } });
    await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: b.slt ? "SLT_SEND_LEAD_NAMED" : "SLT_SEND_LEAD_REMOVED", entityType: "User", entityId: target.id });
    return NextResponse.json({ slt: b.slt });
  });
}
