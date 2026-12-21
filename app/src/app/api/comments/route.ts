import { NextResponse } from "next/server";
import { notifyApprovers } from "@/lib/notify";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { cleanAudience, cleanText } from "@/lib/input";
import { defaultSensitivity } from "@/lib/sensitivity";

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, body.pupilId, "read");
    const family = isParentPool(user.role);
    await requireFamilyWrite(user, pupil.id);
    const text = cleanText(body.body);
    if (!text) return NextResponse.json({ error: "BODY_REQUIRED" }, { status: 400 });
    const audience = family ? "PARENT" : cleanAudience(body.audience, "STAFF");
    if (!audience) return NextResponse.json({ error: "BAD_AUDIENCE" }, { status: 400 });
    const comment = await prisma.comment.create({
      data: {
        authorId: user.id,
        authorRole: user.role,
        body: text,
        // Families always write to the parent audience and need approval.
        audience,
        targetType: "Pupil",
        targetId: pupil.id,
        pupilId: pupil.id,
        tenantId: pupil.tenantId,
        approvalStatus: family ? "SUBMITTED" : "APPROVED",
        // Q1: a health or social care professional's comment carries their class.
        sensitivity: defaultSensitivity(user.role, "observation"),
      },
    });
    if (family) await notifyApprovers(pupil.tenantId, pupil.id);
    return NextResponse.json({ comment });
  });
}
