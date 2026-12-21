import type { Role } from "@prisma/client";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { caseFor } from "@/lib/requests";

/**
 * U13: who reaches a child through the case, with a scope and an end date. The home school's SENCo or
 * head, or the pupil's LA, can see, grant and end links. Advice links are made by advice requests.
 */
const MANAGERS = ["SENCO", "HEADTEACHER", "LA_USER", "LA_ADMIN"];
const SCOPES = ["ADVICE", "PROVISION", "READ"];
const PARTNERS = ["HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"];

async function guard(user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>, pupilId: string) {
  if (!MANAGERS.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
  const pupil = await requirePupilAccess(user, pupilId, "read");
  if ((user.role === "SENCO" || user.role === "HEADTEACHER") && user.organisationId !== pupil.tenantId) throw new AuthzError("FORBIDDEN", 403);
  return pupil;
}

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await guard(user, new URL(req.url).searchParams.get("pupilId") || "");
    const links = await prisma.caseLink.findMany({ where: { pupilId: pupil.id } });
    const users = links.length ? await prisma.user.findMany({ where: { id: { in: links.map((l) => l.userId) } } }) : [];
    const now = new Date();
    // Partners who can be linked: professionals outside the school with an active account.
    const partners = await prisma.user.findMany({ where: { role: { in: PARTNERS as Role[] }, accessRevokedAt: null } });
    return NextResponse.json({
      partners: partners.map((u) => ({ id: u.id, name: u.name, role: u.role, email: u.email })).sort((a, b) => a.name.localeCompare(b.name)),
      links: links.map((l) => ({ ...l, name: users.find((u) => u.id === l.userId)?.name ?? "", role: users.find((u) => u.id === l.userId)?.role ?? "", active: !l.endedAt && (!l.endsAt || l.endsAt > now) })),
    });
  });
}

/** { action: "grant", pupilId, userId, scope, endsAt, basis } or { action: "end", id, reason } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.action === "end") {
      const l = await prisma.caseLink.findUnique({ where: { id: String(b.id || "") } });
      if (!l) throw new AuthzError("NOT_FOUND", 404);
      const pupil = await guard(user, l.pupilId);
      const reason = cleanText(b.reason, 300);
      if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
      await prisma.caseLink.update({ where: { id: l.id }, data: { endedAt: new Date(), endedReason: reason } });
      await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "CASE_LINK_ENDED", entityType: "CaseLink", entityId: l.id, after: { reason } });
      return NextResponse.json({ ok: true });
    }
    if (b.action !== "grant") throw new AuthzError("INVALID_ACTION", 400);
    const pupil = await guard(user, String(b.pupilId || ""));
    if (!SCOPES.includes(b.scope)) throw new AuthzError("INVALID_SCOPE", 400);
    const target = await prisma.user.findUnique({ where: { id: String(b.userId || "") } });
    if (!target || target.accessRevokedAt || !PARTNERS.includes(target.role)) throw new AuthzError("INVALID_USER", 400);
    const endsAt = new Date(String(b.endsAt || ""));
    // Links always end: an end date is required and at most two years away.
    if (Number.isNaN(endsAt.getTime()) || endsAt <= new Date() || endsAt.getTime() - Date.now() > 731 * 86_400_000) throw new AuthzError("END_DATE_REQUIRED", 400);
    const basis = cleanText(b.basis, 300);
    if (!basis) throw new AuthzError("BASIS_REQUIRED", 400);
    const c = await caseFor(pupil);
    const link = await prisma.caseLink.create({ data: { caseId: c.id, pupilId: pupil.id, userId: target.id, scope: b.scope, startsAt: new Date(), endsAt, grantedById: user.id, basis } });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "CASE_LINK_GRANTED", entityType: "CaseLink", entityId: link.id, after: { userId: target.id, scope: b.scope, endsAt } });
    return NextResponse.json({ link });
  });
}
