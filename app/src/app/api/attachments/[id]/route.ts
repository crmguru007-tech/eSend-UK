import { NextResponse } from "next/server";
import { heldFrom } from "@/lib/safeguarding-extra";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, LIMITED_PROVIDER_ROLES, requirePupilAccess, withAuthz } from "@/lib/authz";
import { classAccess } from "@/lib/sensitivity";
import { viewerFor } from "@/lib/sensitivity-server";
import { isParentPool } from "@/lib/rbac";
import { readStored } from "@/lib/storage";
import { sha256 } from "@/lib/crypto";
import { thirdPartyVisible } from "@/lib/documents";
import { writeAudit } from "@/lib/audit";

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpeg: "image/jpeg",
};

/** Download a file. Same access as the pupil; hidden media is not served; the checksum is checked. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const a = await prisma.attachment.findUnique({ where: { id: String(id) } });
    if (!a || a.hiddenAt) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, a.pupilId, "read");
    if ((await heldFrom(user.id, pupil.id)).has(`attachment:${a.id}`)) throw new AuthzError("NOT_FOUND", 404);
    if (classAccess(await viewerFor(user), a.sensitivity, { pupilTenantId: pupil.tenantId, authorId: a.uploadedById }) !== "full") throw new AuthzError("NOT_FOUND", 404);
    if (isParentPool(user.role) && a.kind === "REVIEW_CONTRIBUTION" && a.uploadedById !== user.id) throw new AuthzError("NOT_FOUND", 404);
    if (LIMITED_PROVIDER_ROLES.includes(user.role) && a.uploadedById !== user.id) throw new AuthzError("NOT_FOUND", 404);
    if (!thirdPartyVisible(a, user)) throw new AuthzError("NOT_FOUND", 404);
    const bytes = await readStored(a.storageKey);
    if (sha256(bytes) !== a.checksum) throw new AuthzError("INTEGRITY_FAILURE", 500);
    // Q14: every download is logged.
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FILE_DOWNLOADED", entityType: "Attachment", entityId: a.id, after: { pupilId: pupil.id, kind: a.kind } });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": MIME[a.fileType] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${a.filename.replace(/[^A-Za-z0-9._ -]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  });
}

/** T21: the pupil's LA reviews a third-party document before anyone else outside the LA sees it. { action: "reviewThirdParty" } */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.action !== "reviewThirdParty") throw new AuthzError("INVALID_ACTION", 400);
    if (user.role !== "LA_USER" && user.role !== "LA_ADMIN") throw new AuthzError("FORBIDDEN", 403);
    const a = await prisma.attachment.findUnique({ where: { id: String(id) } });
    if (!a || a.hiddenAt || !a.thirdParty) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, a.pupilId, "read");
    const updated = await prisma.attachment.update({ where: { id: a.id }, data: { thirdPartyReviewedAt: new Date(), thirdPartyReviewedById: user.id } });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "THIRD_PARTY_REVIEWED", entityType: "Attachment", entityId: a.id });
    return NextResponse.json({ attachment: { id: updated.id, thirdPartyReviewedAt: updated.thirdPartyReviewedAt } });
  });
}
