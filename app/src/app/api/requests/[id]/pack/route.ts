import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { toDocx, toHtml } from "@/lib/review-export";
import { canSee, packContent, packHash } from "@/lib/requests";
import { buildEvidencePack } from "@/lib/evidence-pack";
import { displayName } from "@/lib/pupils";

/**
 * T13: the request pack: covering letter under s36, the request, views, consent, what the school has done,
 * the APP-17 checklist and an evidence index. ?format=html (print or save as PDF), docx, manifest (JSON), or
 * pdf: one bookmarked, indexed PDF of the request and every evidence file (PDF/A-2b where the files allow).
 * Restricted safeguarding files are never included; a restricted address is withheld.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const r = await prisma.assessmentRequest.findUnique({ where: { id: String(id) } });
    if (!r) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, r.pupilId, r.requesterUserId === user.id ? "read" : "full");
    if (!(await canSee(user, pupil, r))) throw new AuthzError("NOT_FOUND", 404);
    // T3: finance only for the school's leaders and the LA.
    const includeFinance = (["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === pupil.tenantId) || user.role === "LA_USER" || user.role === "LA_ADMIN";
    const { blocks, manifest, title, files } = await packContent(pupil, r, { includeFinance });
    const fmt = new URL(req.url).searchParams.get("format");
    const format = fmt === "docx" ? "docx" : fmt === "manifest" ? "manifest" : fmt === "pdf" ? "pdf" : "html";
    const html = toHtml(blocks, title);
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "REQUEST_PACK_EXPORTED", entityType: "AssessmentRequest", entityId: r.id, after: { format } });
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (format === "manifest") return NextResponse.json({ ...manifest, letterSha256: packHash(html) }, { headers });
    if (format === "pdf") {
      const requester = r.requesterName ?? (await prisma.user.findUnique({ where: { id: r.requesterUserId } }))?.name ?? "";
      const out = await buildEvidencePack({ title, childName: displayName(pupil), requesterLabel: requester, blocks, files });
      return new NextResponse(Buffer.from(out.bytes), {
        headers: {
          ...headers,
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${out.filename.replace(/"/g, "")}"`,
          "X-Esend-Pages": String(out.totalPages),
          "X-Esend-Pdfa": out.pdfa ? "2b" : "none",
          "X-Esend-Excluded": String(out.excluded.length),
        },
      });
    }
    if (format === "docx") {
      return new NextResponse(new Uint8Array(toDocx(blocks, title)), {
        headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": 'attachment; filename="request-for-assessment.docx"' },
      });
    }
    return new NextResponse(html, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } });
  });
}
