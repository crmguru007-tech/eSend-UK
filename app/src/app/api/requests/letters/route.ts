import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { UploadError, saveAttachment } from "@/lib/attachments";
import { LETTER_KINDS, canSee, recordLetter, suggestLetterDate } from "@/lib/requests";

/**
 * T16: record a letter from the LA against a sent request. JSON { requestId, kind, letterDate, note? } or
 * multipart with a file. With a file and no date, answers 400 DATE_REQUIRED with a date suggested from the
 * file name for the person to confirm.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const multipart = (req.headers.get("content-type") || "").includes("multipart/form-data");
    let fields: Record<string, unknown>;
    let file: File | null = null;
    if (multipart) {
      const form = await req.formData().catch(() => null);
      if (!form) throw new AuthzError("INVALID_FORM", 400);
      fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      const f = form.get("file");
      file = f instanceof Blob ? (f as File) : null;
    } else fields = await req.json().catch(() => ({}));
    const r = await prisma.assessmentRequest.findUnique({ where: { id: String(fields.requestId || "") } });
    if (!r) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, r.pupilId, "read");
    if (!(await canSee(user, pupil, r))) throw new AuthzError("NOT_FOUND", 404);
    if (!fields.letterDate) {
      const suggestedDate = file ? suggestLetterDate(file.name || "") : null;
      return NextResponse.json({ error: "DATE_REQUIRED", suggestedDate }, { status: 400 });
    }
    const letterDate = new Date(String(fields.letterDate));
    if (!(LETTER_KINDS as readonly string[]).includes(String(fields.kind)) || Number.isNaN(letterDate.getTime())) throw new AuthzError("INVALID_LETTER", 400);
    let attachmentId: string | null = null;
    if (file) {
      try {
        const a = await saveAttachment({ tenantId: pupil.tenantId, pupilId: pupil.id, kind: "LA_LETTER", ownerId: r.id, filename: file.name || "letter", bytes: Buffer.from(await file.arrayBuffer()), uploadedById: user.id, meta: { docType: "LA_LETTER" } });
        attachmentId = a.id;
      } catch (e) {
        if (e instanceof UploadError) throw new AuthzError(e.code, e.status);
        throw e;
      }
    }
    const letter = await recordLetter(user, pupil, r, { kind: String(fields.kind || ""), letterDate, note: cleanText(fields.note, 1000), attachmentId });
    return NextResponse.json({ letter });
  });
}
