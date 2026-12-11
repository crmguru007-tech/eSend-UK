import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, PROFESSIONAL_ROLES, requirePupilAccess, withAuthz, reauthRedirect } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { packBlocks, toDocx, toHtml } from "@/lib/review-export";
import { writeAudit } from "@/lib/audit";

/** I5: export a circulated review pack. ?format=docx (Word) or html (accessible page to print or save as PDF). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const again = reauthRedirect(user, req);
  if (again) return again;
  const { id } = await params;
  return withAuthz(async () => {
    // Same people who see the pack's contents on screen: school leads and the LA, not families or outside services.
    if (isParentPool(user.role) || PROFESSIONAL_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pack = await prisma.reviewPack.findUnique({ where: { id: String(id) } });
    if (!pack) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, pack.pupilId, "read");
    if (pack.status !== "FROZEN" || !pack.snapshotJson) throw new AuthzError("NOT_CIRCULATED", 409);
    const blocks = packBlocks(pack.snapshotJson as Parameters<typeof packBlocks>[0]);
    const title = "Annual review pack";
    const format = new URL(req.url).searchParams.get("format") === "docx" ? "docx" : "html";
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_PACK_EXPORTED", entityType: "ReviewPack", entityId: pack.id, after: { format } });
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (format === "docx") {
      return new NextResponse(new Uint8Array(toDocx(blocks, title)), {
        headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": 'attachment; filename="review-pack.docx"' },
      });
    }
    return new NextResponse(toHtml(blocks, title), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } });
  });
}
