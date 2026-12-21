import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { LANGUAGES } from "@/lib/comms";
import { roleLabel } from "@/lib/governance";

/**
 * S2: what eSEND told whom about this child, and whether it arrived. School leaders and the council see
 * everyone's; a family member sees their own. Emails hold only a link, so the log lists them by kind.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "read");
    const family = isParentPool(user.role);
    const lead = ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId;
    const la = ["LA_USER", "LA_ADMIN"].includes(user.role);
    if (!family && !lead && !la) throw new AuthzError("FORBIDDEN", 403);
    const links = await prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id } });
    const familyIds = links.map((l) => l.parentUserId);
    const all = await prisma.notification.findMany({ where: family ? { userId: user.id } : {} });
    const about = all.filter((n) => n.link.includes(`/app/pupils/${pupil.id}`) || n.link.includes(`pupil=${pupil.id}`));
    const people = await prisma.user.findMany({ where: { id: { in: [...new Set([...about.map((n) => n.userId), ...familyIds])] } }, select: { id: true, name: true, role: true, language: true, notifyChannel: true } });
    const who = (uid: string) => people.find((p) => p.id === uid);
    const emails = await prisma.emailOutbox.findMany({ where: { toUserId: { in: family ? [user.id] : familyIds } } });
    return NextResponse.json({
      notifications: about
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 200)
        .map((n) => ({ id: n.id, to: who(n.userId)?.name ?? "Someone", toRole: roleLabel(who(n.userId)?.role ?? ""), title: n.title, at: n.createdAt, readAt: n.readAt })),
      familyEmails: emails
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 200)
        .map((e) => ({ id: e.id, to: who(e.toUserId ?? "")?.name ?? "Family member", kind: e.template, status: e.status, at: e.createdAt, sentAt: e.sentAt, heldUntil: e.notBefore })),
      familyNeeds: family
        ? []
        : people.filter((p) => familyIds.includes(p.id)).map((p) => ({ name: p.name, language: LANGUAGES[p.language] ?? p.language, needsLanguageSupport: p.language !== "en", channel: p.notifyChannel })),
    });
  });
}
