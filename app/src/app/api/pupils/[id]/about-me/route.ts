import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";

/**
 * "About me" (H4): the child's strengths, likes and views, kept current by the SENCo beside
 * Section A. It is a school record, separate from the plan, so the official text never changes.
 */
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, (await ctx.params).id, "full");
    const profile = await prisma.aboutMeProfile.findUnique({ where: { pupilId: pupil.id } });
    return NextResponse.json({ body: profile?.body ?? "", updatedAt: profile?.updatedAt ?? null });
  });
}

export async function PUT(req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    if (user.role !== "SENCO") throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, (await ctx.params).id, "home");
    const b = await req.json().catch(() => ({}));
    const body = cleanText(b.body, 10_000);
    if (!body) throw new AuthzError("BODY_REQUIRED", 400);
    const before = await prisma.aboutMeProfile.findUnique({ where: { pupilId: pupil.id } });
    const profile = await prisma.aboutMeProfile.upsert({
      where: { pupilId: pupil.id },
      create: { pupilId: pupil.id, body },
      update: { body },
    });
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: "ABOUT_ME_UPDATED",
      entityType: "Pupil",
      entityId: pupil.id,
      before: before ? { body: before.body } : undefined,
      after: { body },
    });
    return NextResponse.json({ body: profile.body, updatedAt: profile.updatedAt });
  });
}
