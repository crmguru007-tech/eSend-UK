import { hasRecentAuth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";

/**
 * Block a named adult from one pupil (A4). Only the home school's SENCo or DPO may see,
 * add or lift blocks; the reason is visible to them alone and never written to the audit
 * trail or shown to the blocked person, who just gets the ordinary "no access" answer.
 */
const BLOCK_ROLES = ["SENCO", "DPO"];

async function guard(user: SessionUser, pupilId: string) {
  if (!BLOCK_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
  return requirePupilAccess(user, pupilId, "home");
}

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await guard(user, (await ctx.params).id);
    const blocks = await prisma.accessBlock.findMany({ where: { pupilId: pupil.id } });
    const users = blocks.length
      ? await prisma.user.findMany({
          where: { id: { in: blocks.map((b) => b.blockedUserId) } },
          select: { id: true, name: true, email: true, role: true },
        })
      : [];
    const byId = new Map(users.map((x) => [x.id, x]));
    return NextResponse.json({
      blocks: blocks.map((b) => ({
        id: b.id,
        createdAt: b.createdAt,
        reasonInternal: b.reasonInternal,
        user: byId.get(b.blockedUserId) ?? { id: b.blockedUserId, name: "Unknown user", email: null, role: null },
      })),
    });
  });
}

export async function POST(req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await guard(user, (await ctx.params).id);
    const body = await req.json().catch(() => ({}));
    const reason = cleanText(body.reason, 1000);
    if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const target = body.userId
      ? await prisma.user.findUnique({ where: { id: String(body.userId) } })
      : email
        ? await prisma.user.findFirst({ where: { email } })
        : null;
    if (!target) throw new AuthzError("USER_NOT_FOUND", 404);
    if (target.id === user.id) throw new AuthzError("CANNOT_BLOCK_SELF", 400);
    if (target.role === "SYSTEM_ADMIN") throw new AuthzError("CANNOT_BLOCK_SYSTEM_ADMIN", 400);
    const existing = await prisma.accessBlock.findFirst({ where: { pupilId: pupil.id, blockedUserId: target.id } });
    if (existing) return NextResponse.json({ block: { id: existing.id } });
    const block = await prisma.accessBlock.create({
      data: { pupilId: pupil.id, blockedUserId: target.id, reasonInternal: reason, createdById: user.id },
    });
    // Stop routine access through an assignment too, so the pupil drops off their lists.
    await prisma.pupilAssignment.updateMany({ where: { pupilId: pupil.id, userId: target.id }, data: { active: false } });
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: "ACCESS_BLOCK_ADDED",
      entityType: "Pupil",
      entityId: pupil.id,
      after: { blockId: block.id, blockedUserId: target.id },
    });
    return NextResponse.json({ block: { id: block.id } });
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await guard(user, (await ctx.params).id);
    const blockId = new URL(req.url).searchParams.get("blockId");
    const block = blockId ? await prisma.accessBlock.findUnique({ where: { id: blockId } }) : null;
    if (!block || block.pupilId !== pupil.id) throw new AuthzError("NOT_FOUND", 404);
    await prisma.accessBlock.delete({ where: { id: block.id } });
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: "ACCESS_BLOCK_REMOVED",
      entityType: "Pupil",
      entityId: pupil.id,
      before: { blockId: block.id, blockedUserId: block.blockedUserId },
    });
    return NextResponse.json({ ok: true });
  });
}
