import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { isDocType, DOC_TYPES } from "@/lib/documents";
import { SecureLinkError, createSecureLink } from "@/lib/secure-link";

/** T22: ask a named person for a named document by a secure, expiring link. SENCo, head, or the pupil's LA. */
const ASKERS = ["SENCO", "HEADTEACHER", "LA_USER", "LA_ADMIN"];
const mayAsk = (role: string, org: string | null, tenantId: string) => (role === "SENCO" || role === "HEADTEACHER" ? org === tenantId : role === "LA_USER" || role === "LA_ADMIN");

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "read");
    if (!mayAsk(user.role, user.organisationId, pupil.tenantId)) return NextResponse.json({ requests: [], canAsk: false });
    const rows = await prisma.documentRequest.findMany({ where: { pupilId: pupil.id } });
    const now = new Date();
    return NextResponse.json({
      canAsk: true,
      requests: rows
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((r) => ({ ...r, docLabel: DOC_TYPES[r.docType]?.label ?? r.docType, status: r.status === "OPEN" && r.dueBy && r.dueBy < now ? "OVERDUE" : r.status })),
    });
  });
}

/** { action: "ask", pupilId, recipientName, recipientEmail, docType, message?, dueBy? } or { action: "cancel", id } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!ASKERS.includes(user.role)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.action === "cancel") {
      const r = await prisma.documentRequest.findUnique({ where: { id: String(b.id || "") } });
      if (!r) throw new AuthzError("NOT_FOUND", 404);
      const pupil = await requirePupilAccess(user, r.pupilId, "read");
      if (!mayAsk(user.role, user.organisationId, pupil.tenantId) || r.status !== "OPEN") throw new AuthzError("FORBIDDEN", 403);
      await prisma.documentRequest.update({ where: { id: r.id }, data: { status: "CANCELLED" } });
      const links = await prisma.secureLink.findMany({ where: { purpose: "DOCUMENT", targetId: r.id } });
      for (const l of links) await prisma.secureLink.update({ where: { id: l.id }, data: { revokedAt: new Date() } });
      await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "DOCUMENT_REQUEST_CANCELLED", entityType: "DocumentRequest", entityId: r.id });
      return NextResponse.json({ ok: true });
    }
    if (b.action !== "ask") throw new AuthzError("INVALID_ACTION", 400);
    const pupil = await requirePupilAccess(user, String(b.pupilId || ""), "read");
    if (!mayAsk(user.role, user.organisationId, pupil.tenantId)) throw new AuthzError("FORBIDDEN", 403);
    const recipientName = cleanText(b.recipientName, 200);
    if (!recipientName) throw new AuthzError("NAME_REQUIRED", 400);
    if (!isDocType(b.docType)) throw new AuthzError("DOC_TYPE_REQUIRED", 400);
    const dueBy = b.dueBy ? new Date(String(b.dueBy)) : null;
    if (dueBy && (Number.isNaN(dueBy.getTime()) || dueBy < new Date())) throw new AuthzError("INVALID_DATE", 400);
    const dr = await prisma.documentRequest.create({
      data: { pupilId: pupil.id, tenantId: pupil.tenantId, requestedById: user.id, recipientName, recipientEmail: String(b.recipientEmail || "").trim().toLowerCase(), docType: b.docType, message: cleanText(b.message, 1000), dueBy, status: "OPEN" },
    });
    try {
      await createSecureLink({ purpose: "DOCUMENT", targetId: dr.id, pupilId: pupil.id, tenantId: pupil.tenantId, email: dr.recipientEmail, name: recipientName, createdById: user.id });
    } catch (e) {
      await prisma.documentRequest.update({ where: { id: dr.id }, data: { status: "CANCELLED" } });
      if (e instanceof SecureLinkError) throw new AuthzError(e.code, e.status);
      throw e;
    }
    // The audit records who was asked for what, never the link.
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "DOCUMENT_REQUESTED", entityType: "DocumentRequest", entityId: dr.id, after: { docType: dr.docType, recipientName } });
    return NextResponse.json({ request: dr });
  });
}
