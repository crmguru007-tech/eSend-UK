import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { cleanText } from "@/lib/input";
import { DOC_TYPES } from "@/lib/documents";
import { UploadError, saveAttachment } from "@/lib/attachments";
import { COOKIE, SESSION_MINUTES, SecureLinkError, markUsed, openLink, requireVerified, sendCode, verifyCode } from "@/lib/secure-link";
import { adviceTaskFor, submitAdviceByLink } from "@/lib/advice";

/**
 * T22 and U2: what someone without an account does with a secure link. Before the one-time code, only the
 * kind of task shows; after it, the task itself (the document asked for, or the advice request).
 */
const fail = (e: unknown) => {
  if (e instanceof SecureLinkError) return NextResponse.json({ error: e.code }, { status: e.status });
  if (e instanceof UploadError) return NextResponse.json({ error: e.code }, { status: e.status });
  throw e;
};
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") || "";
  try {
    const link = await openLink(token);
    const secret = (await cookies()).get(`${COOKIE}_${link.id}`)?.value;
    let task: Record<string, unknown> | null = null;
    try {
      await requireVerified(token, secret);
      if (link.purpose === "DOCUMENT") {
        const dr = await prisma.documentRequest.findUnique({ where: { id: link.targetId } });
        const pupil = await prisma.pupil.findUnique({ where: { id: link.pupilId } });
        task = { kind: "DOCUMENT", document: DOC_TYPES[dr?.docType ?? ""]?.label ?? dr?.docType, message: dr?.message, dueBy: dr?.dueBy, child: pupil ? `${pupil.preferredName || pupil.legalName.split(" ")[0]} (born ${pupil.dateOfBirth.toISOString().slice(0, 10)})` : null };
      } else task = await adviceTaskFor(link);
    } catch {
      task = null;
    }
    return NextResponse.json({ purpose: link.purpose, name: link.name, expiresAt: link.expiresAt, verified: Boolean(task), task }, { headers: noStore });
  } catch (e) {
    return fail(e);
  }
}

/** JSON { token, action: "code" | "verify", code? } or JSON { token, action: "advice", ... } or multipart { token, file, ... }. */
export async function POST(req: Request) {
  try {
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await req.formData();
      const token = String(form.get("token") || "");
      const link0 = await openLink(token);
      const link = await requireVerified(token, (await cookies()).get(`${COOKIE}_${link0.id}`)?.value);
      const file = form.get("file");
      if (!(file instanceof Blob)) return NextResponse.json({ error: "FILE_REQUIRED" }, { status: 400 });
      if (link.purpose !== "DOCUMENT") return NextResponse.json({ error: "WRONG_TASK" }, { status: 400 });
      const dr = await prisma.documentRequest.findUnique({ where: { id: link.targetId } });
      if (!dr || dr.status !== "OPEN") return NextResponse.json({ error: "NO_LONGER_OPEN" }, { status: 409 });
      const rd = form.get("reportDate");
      const reportDate = typeof rd === "string" && rd ? new Date(rd) : null;
      if (reportDate && (Number.isNaN(reportDate.getTime()) || reportDate > new Date())) return NextResponse.json({ error: "INVALID_REPORT_DATE" }, { status: 400 });
      const a = await saveAttachment({
        tenantId: link.tenantId,
        pupilId: link.pupilId,
        kind: "EVIDENCE",
        ownerId: dr.id,
        filename: (file as File).name || "document",
        bytes: Buffer.from(await file.arrayBuffer()),
        uploadedById: dr.requestedById,
        caption: `Sent by ${dr.recipientName} through a secure link`,
        sensitivity: "S1",
        meta: { docType: dr.docType, authorName: cleanText(form.get("authorName"), 200) || dr.recipientName, reportDate, thirdParty: form.get("thirdParty") === "true" },
      });
      await prisma.documentRequest.update({ where: { id: dr.id }, data: { status: "RECEIVED", attachmentId: a.id, receivedAt: new Date() } });
      await markUsed(link.id);
      await writeAudit({ tenantId: link.tenantId, actorId: null, actorRole: null, action: "DOCUMENT_RECEIVED_BY_LINK", entityType: "DocumentRequest", entityId: dr.id, after: { attachmentId: a.id, by: dr.recipientName } });
      await notify([dr.requestedById], "request", "A document you asked for has arrived", `/app/pupils/${link.pupilId}`);
      return NextResponse.json({ ok: true });
    }
    const b = await req.json().catch(() => ({}));
    const token = String(b.token || "");
    if (b.action === "code") return NextResponse.json(await sendCode(token));
    if (b.action === "verify") {
      const { secret, link } = await verifyCode(token, String(b.code || ""));
      const res = NextResponse.json({ ok: true });
      res.cookies.set(`${COOKIE}_${link.id}`, secret, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: SESSION_MINUTES * 60 });
      return res;
    }
    if (b.action === "advice") {
      const link0 = await openLink(token);
      const link = await requireVerified(token, (await cookies()).get(`${COOKIE}_${link0.id}`)?.value);
      return NextResponse.json(await submitAdviceByLink(link, b));
    }
    return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
  } catch (e) {
    return fail(e);
  }
}
