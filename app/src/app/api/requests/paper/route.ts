import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { UploadError, saveAttachment } from "@/lib/attachments";
import { prisma } from "@/lib/db";
import { PAPER_ROUTES } from "@/lib/request-rules";
import { RequestError, recordPaperRequest } from "@/lib/requests";

/**
 * T7 (R7): council staff enter a request that arrived on paper. Multipart: pupilId, route, requesterName,
 * receivedOn (YYYY-MM-DD), note?, familyView?, and file (the scan, required).
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    if (!["LA_USER", "LA_ADMIN"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const form = await req.formData().catch(() => null);
    if (!form) throw new AuthzError("INVALID_FORM", 400);
    const fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
    const pupil = await requirePupilAccess(user, String(fields.pupilId || ""), "read");
    const f = form.get("file");
    if (!(f instanceof Blob) || !f.size) throw new AuthzError("PAPER_COPY_REQUIRED", 400);
    if (!fields.receivedOn || !/^\d{4}-\d{2}-\d{2}$/.test(fields.receivedOn)) throw new AuthzError("INVALID_DATE", 400);
    // Check what can be checked before the file is stored, so a refused entry leaves no orphan file.
    if (!(PAPER_ROUTES as readonly string[]).includes(fields.route)) throw new AuthzError("INVALID_ROUTE", 400);
    if (!fields.requesterName?.trim()) throw new AuthzError("REQUESTER_NAME_REQUIRED", 400);
    if (new Date(fields.receivedOn) > new Date()) throw new AuthzError("INVALID_DATE", 400);
    const open = (await prisma.assessmentRequest.findMany({ where: { pupilId: pupil.id, status: { in: ["DRAFT", "SUBMITTED"] } } })).find((x) => x.route !== "R6");
    if (open) return NextResponse.json({ error: "REQUEST_EXISTS", existingId: open.id }, { status: 409 });
    let attachmentId: string;
    try {
      const a = await saveAttachment({ tenantId: pupil.tenantId, pupilId: pupil.id, kind: "EVIDENCE", filename: (f as File).name || "paper-request", bytes: Buffer.from(await f.arrayBuffer()), uploadedById: user.id, caption: "Paper request as received", meta: { docType: "OTHER", reportDate: new Date(fields.receivedOn), authorName: fields.requesterName || undefined } });
      attachmentId = a.id;
    } catch (e) {
      if (e instanceof UploadError) throw new AuthzError(e.code, e.status);
      throw e;
    }
    try {
      const r = await recordPaperRequest(user, pupil, { ...fields, attachmentId });
      return NextResponse.json({ request: r });
    } catch (e) {
      const existingId = (e as { existingId?: string }).existingId;
      if (e instanceof RequestError && existingId) return NextResponse.json({ error: e.code, existingId }, { status: e.status });
      throw e;
    }
  });
}
