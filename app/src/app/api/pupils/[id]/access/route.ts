import { hasRecentAuth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canManagePupils } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { createPasswordSetToken } from "@/lib/invites";
import { writeAudit } from "@/lib/audit";
import { linkParentsByEmail, setPupilAssignments, unlinkParent, type ParentInvite } from "@/lib/pupils";

async function accessSummary(pupilId: string) {
  const [assignments, parents] = await Promise.all([
    prisma.pupilAssignment.findMany({
      where: { pupilId, active: true },
      include: { user: { select: { id: true, name: true, email: true, role: true } } },
    }),
    prisma.parentPupilLink.findMany({
      where: { pupilId },
      include: {
        parentUser: { select: { id: true, name: true, email: true, role: true, passwordSetRequired: true } },
      },
    }),
  ]);
  return {
    assignees: assignments.map((a) => a.user),
    parents: parents.map((l) => ({
      id: l.parentUser.id,
      name: l.parentUser.name,
      email: l.parentUser.email,
      hasParentalResponsibility: l.hasParentalResponsibility,
      access: l.access ?? "FULL",
      activated: !l.parentUser.passwordSetRequired,
    })),
  };
}

/** Current assignees + parent links for a pupil. Staff only (not families, not LA). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const { id } = await ctx.params;
    const pupil = await requirePupilAccess(user, id, "record");
    return NextResponse.json(await accessSummary(pupil.id));
  });
}

/** Replace staff assignments, link/unlink parents, or reissue an invite — home school leaders only. */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  if (!canManagePupils(user.role)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  return withAuthz(async () => {
    const { id } = await ctx.params;
    const pupil = await requirePupilAccess(user, id, "home");

    const body = await req.json().catch(() => ({}));
    const assigneeUserIds: string[] | undefined = Array.isArray(body.assigneeUserIds)
      ? body.assigneeUserIds.filter((x: unknown) => typeof x === "string")
      : undefined;
    const parentEmails: string[] | undefined = Array.isArray(body.parentEmails)
      ? body.parentEmails.filter((x: unknown) => typeof x === "string")
      : typeof body.parentEmails === "string"
        ? body.parentEmails.split(/[,;]+/).map((e: string) => e.trim()).filter(Boolean)
        : undefined;
    const unlinkParentUserId: string | undefined =
      typeof body.unlinkParentUserId === "string" ? body.unlinkParentUserId : undefined;
    const reinviteParentUserId: string | undefined =
      typeof body.reinviteParentUserId === "string" ? body.reinviteParentUserId : undefined;

    const parentAccess =
      body.parentAccess && typeof body.parentAccess.parentUserId === "string" && ["FULL", "VIEW_ONLY"].includes(body.parentAccess.access)
        ? (body.parentAccess as { parentUserId: string; access: "FULL" | "VIEW_ONLY" })
        : undefined;
    const invites: ParentInvite[] = [];
    try {
      if (assigneeUserIds) {
        await setPupilAssignments({
          pupilId: pupil.id,
          tenantId: pupil.tenantId,
          userIds: assigneeUserIds,
          actorId: user.id,
          actorRole: user.role,
        });
      }
      if (parentEmails?.length) {
        const result = await linkParentsByEmail({
          pupilId: pupil.id,
          tenantId: pupil.tenantId,
          parentEmails,
          actorId: user.id,
          actorRole: user.role,
          replace: Boolean(body.replaceParents),
        });
        invites.push(...result.invites);
      }
      if (unlinkParentUserId) {
        await unlinkParent({
          pupilId: pupil.id,
          parentUserId: unlinkParentUserId,
          tenantId: pupil.tenantId,
          actorId: user.id,
          actorRole: user.role,
        });
      }
      if (parentAccess) {
        // A8: each parent's level is set separately; read-only parents cannot comment, raise or contribute.
        const link = await prisma.parentPupilLink.findFirst({ where: { pupilId: pupil.id, parentUserId: parentAccess.parentUserId } });
        if (!link) throw new AuthzError("NOT_FOUND", 404);
        await prisma.parentPupilLink.update({ where: { id: link.id }, data: { access: parentAccess.access } });
        await writeAudit({
          tenantId: pupil.tenantId,
          actorId: user.id,
          actorRole: user.role,
          action: "PARENT_ACCESS_SET",
          entityType: "ParentPupilLink",
          entityId: link.id,
          before: { access: link.access ?? "FULL" },
          after: { access: parentAccess.access },
        });
      }
      if (reinviteParentUserId) {
        // Only for a parent linked to THIS pupil who has not activated their account yet.
        const link = await prisma.parentPupilLink.findFirst({
          where: { pupilId: pupil.id, parentUserId: reinviteParentUserId },
        });
        const parent = link
          ? await prisma.user.findUnique({ where: { id: reinviteParentUserId } })
          : null;
        if (!parent) throw new AuthzError("NOT_FOUND", 404);
        if (!parent.passwordSetRequired) throw new AuthzError("ALREADY_ACTIVATED", 400);
        const invite = await createPasswordSetToken({ userId: parent.id, createdById: user.id });
        invites.push({ email: parent.email, url: invite.url });
        await writeAudit({
          tenantId: pupil.tenantId,
          actorId: user.id,
          actorRole: user.role,
          action: "PARENT_INVITE_REISSUED",
          entityType: "User",
          entityId: parent.id,
        });
      }
    } catch (e) {
      if (e instanceof AuthzError) throw e;
      const err = e as Error & { code?: string; message?: string };
      return NextResponse.json({ error: err.code || err.message, message: err.message }, { status: 400 });
    }

    return NextResponse.json(
      { ok: true, ...(await accessSummary(pupil.id)), invites },
      { headers: { "Cache-Control": "no-store" } }
    );
  });
}
