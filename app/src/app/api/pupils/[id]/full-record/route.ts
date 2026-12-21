import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, LIMITED_PROVIDER_ROLES, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";

/** L38: outside professionals working with this child, and which of them may see the whole record. SENCo and head. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "home");
    if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const [assigned, links, grants] = await Promise.all([
      prisma.pupilAssignment.findMany({ where: { pupilId: pupil.id, active: true } }),
      prisma.caseLink.findMany({ where: { pupilId: pupil.id, endedAt: null } }),
      prisma.fullRecordGrant.findMany({ where: { pupilId: pupil.id, endedAt: null } }),
    ]);
    const people = await prisma.user.findMany({ where: { id: { in: [...assigned.map((a) => a.userId), ...links.map((l) => l.userId)] }, role: { in: LIMITED_PROVIDER_ROLES }, accessRevokedAt: null }, select: { id: true, name: true, role: true } });
    const now = new Date();
    return NextResponse.json({
      people: people.map((p) => {
        const g = grants.find((x) => x.userId === p.id && (!x.endsAt || x.endsAt > now));
        return { ...p, grant: g ? { id: g.id, reason: g.reason, endsAt: g.endsAt } : null };
      }),
    });
  });
}

/** { action: "grant", userId, reason, endsAt? } | { action: "end", grantId } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "home");
    if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const b = await req.json().catch(() => ({}));
    if (b.action === "end") {
      const g = await prisma.fullRecordGrant.findUnique({ where: { id: String(b.grantId || "") } });
      if (!g || g.pupilId !== pupil.id || g.endedAt) throw new AuthzError("NOT_FOUND", 404);
      await prisma.fullRecordGrant.update({ where: { id: g.id }, data: { endedAt: new Date() } });
      await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FULL_RECORD_GRANT_ENDED", entityType: "FullRecordGrant", entityId: g.id });
      return NextResponse.json({ ok: true });
    }
    if (b.action !== "grant") throw new AuthzError("INVALID_ACTION", 400);
    const reason = cleanText(b.reason, 500) ?? "";
    if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
    const target = await prisma.user.findUnique({ where: { id: String(b.userId || "") } });
    if (!target || !LIMITED_PROVIDER_ROLES.includes(target.role) || target.accessRevokedAt) throw new AuthzError("INVALID_PERSON", 400);
    // They must already work with the child.
    const works = (await prisma.pupilAssignment.findFirst({ where: { pupilId: pupil.id, userId: target.id, active: true } })) || (await prisma.caseLink.findFirst({ where: { pupilId: pupil.id, userId: target.id, endedAt: null } }));
    if (!works) throw new AuthzError("NOT_WORKING_WITH_CHILD", 400);
    const endsAt = b.endsAt ? new Date(String(b.endsAt)) : null;
    if (endsAt && (Number.isNaN(endsAt.getTime()) || endsAt <= new Date())) throw new AuthzError("INVALID_DATE", 400);
    const g = await prisma.fullRecordGrant.create({ data: { pupilId: pupil.id, tenantId: pupil.tenantId, userId: target.id, grantedById: user.id, reason, endsAt, createdAt: new Date() } });
    await notify([target.id], "statutory", "You can now see the whole record of a child you work with", `/app/pupils/${pupil.id}`);
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FULL_RECORD_GRANTED", entityType: "FullRecordGrant", entityId: g.id, after: { userId: target.id, endsAt } });
    return NextResponse.json({ grant: g });
  });
}
