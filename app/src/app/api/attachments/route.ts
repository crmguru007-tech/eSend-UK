import { NextResponse } from "next/server";
import { heldFrom } from "@/lib/safeguarding-extra";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireFamilyWrite, limitedView, requirePupilAccess, withAuthz } from "@/lib/authz";
import { chooseSensitivity, classAccess, defaultSensitivity } from "@/lib/sensitivity";
import { viewerFor } from "@/lib/sensitivity-server";
import { isParentPool } from "@/lib/rbac";
import { cleanText } from "@/lib/input";
import { MEDIA_CONSENT, UploadError, currentConsent, saveAttachment } from "@/lib/attachments";
import { notifyApprovers } from "@/lib/notify";
import { writeAudit } from "@/lib/audit";
import { NEED_AREAS, isDocType, parseGraduatedRef, possiblyOutOfDate, thirdPartyVisible } from "@/lib/documents";

/** T21: type, author, report date, consent purpose, need, and whether it holds third-party information. */
function evidenceMeta(form: FormData) {
  const docType = form.get("docType");
  if (!isDocType(docType)) throw new AuthzError("DOC_TYPE_REQUIRED", 400);
  const rd = form.get("reportDate");
  const reportDate = typeof rd === "string" && rd ? new Date(rd) : null;
  if (reportDate && (Number.isNaN(reportDate.getTime()) || reportDate > new Date())) throw new AuthzError("INVALID_REPORT_DATE", 400);
  const need = form.get("needArea");
  if (need && !(NEED_AREAS as readonly string[]).includes(String(need))) throw new AuthzError("INVALID_NEED_AREA", 400);
  return {
    docType,
    authorName: cleanText(form.get("authorName"), 200),
    reportDate,
    consentPurpose: cleanText(form.get("consentPurpose"), 100),
    needArea: need ? String(need) : null,
    thirdParty: form.get("thirdParty") === "true",
  };
}


/** N8: the outcomes and provision items a file is evidence for; only this pupil's own items are kept. */
async function planLinks(form: FormData, pupilId: string) {
  const ids = (k: string) => form.getAll(k).flatMap((v) => String(v).split(",")).map((x) => x.trim()).filter(Boolean).slice(0, 30);
  const o = ids("outcomeIds");
  const pIds = ids("provisionIds");
  if (!o.length && !pIds.length) return null;
  const [outcomes, provisions] = await Promise.all([
    o.length ? prisma.outcome.findMany({ where: { id: { in: o }, pupilId } }) : [],
    pIds.length ? prisma.provisionItem.findMany({ where: { id: { in: pIds }, pupilId } }) : [],
  ]);
  return { outcomeIdsJson: outcomes.map((x) => x.id), provisionIdsJson: provisions.map((x) => x.id) };
}

/** List a pupil's files: ?pupilId=&kind=MEDIA|REVIEW_CONTRIBUTION|EVIDENCE|LA_LETTER */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const url = new URL(req.url);
    const pupil = await requirePupilAccess(user, url.searchParams.get("pupilId") ?? "", "read");
    const asked = url.searchParams.get("kind");
    const kind = asked === "REVIEW_CONTRIBUTION" || asked === "EVIDENCE" || asked === "LA_LETTER" ? asked : "MEDIA";
    const held = await heldFrom(user.id, pupil.id);
    // 360 feedback (video 11): ?graduatedCycle= narrows evidence to one graduated approach cycle.
    const cycle = url.searchParams.get("graduatedCycle");
    const rows = (await prisma.attachment.findMany({ where: { pupilId: pupil.id, kind, hiddenAt: null }, orderBy: { createdAt: "desc" } }))
      .filter((a) => !cycle || a.graduatedRef === cycle || a.graduatedRef?.startsWith(`${cycle}:`)).filter((a) => !held.has(`attachment:${a.id}`));
    // Families see media and their own review uploads only.
    // U9: a commissioned provider sees only the files they uploaded.
    const family = (isParentPool(user.role) && kind === "REVIEW_CONTRIBUTION") || (await limitedView(user, pupil.id)) ? rows.filter((r) => r.uploadedById === user.id) : rows;
    // Q1: files have no summary, so only people with full access to their class see them.
    const viewer = await viewerFor(user);
    const visible = family.filter((a) => classAccess(viewer, a.sensitivity, { pupilTenantId: pupil.tenantId, authorId: a.uploadedById }) === "full" && thirdPartyVisible(a, user));
    return NextResponse.json({
      attachments: visible.map((a) => ({
        id: a.id,
        filename: a.filename,
        fileType: a.fileType,
        sizeBytes: a.sizeBytes,
        caption: a.caption,
        ownerId: a.ownerId,
        createdAt: a.createdAt,
        docType: a.docType,
        authorName: a.authorName,
        reportDate: a.reportDate,
        needArea: a.needArea,
        thirdParty: a.thirdParty,
        awaitingThirdPartyReview: Boolean(a.thirdParty && !a.thirdPartyReviewedAt),
        possiblyOutOfDate: possiblyOutOfDate(a.reportDate),
        outcomeIds: (a.outcomeIdsJson as string[] | null) ?? [],
        provisionIds: (a.provisionIdsJson as string[] | null) ?? [],
        graduatedRef: a.graduatedRef,
      })),
    });
  });
}

/** Upload (multipart): file, kind, and pupilId for MEDIA or contributionId for REVIEW_CONTRIBUTION; caption optional. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof Blob)) throw new AuthzError("FILE_REQUIRED", 400);
    const kind = form.get("kind");
    const filename = (file as File).name || "upload";
    const bytes = Buffer.from(await file.arrayBuffer());
    const caption = cleanText(form.get("caption"), 300) || null;
    try {
      if (kind === "REVIEW_CONTRIBUTION") {
        // H2: the person asked to contribute adds files to their contribution.
        const c = await prisma.reviewContribution.findUnique({ where: { id: String(form.get("contributionId") || "") } });
        if (!c || c.contributorUserId !== user.id) throw new AuthzError("NOT_FOUND", 404);
        const pack = await prisma.reviewPack.findUniqueOrThrow({ where: { id: c.reviewPackId } });
        if (pack.status === "FROZEN") throw new AuthzError("PACK_FROZEN", 409);
        const pupil = await requirePupilAccess(user, pack.pupilId, "read");
        await requireFamilyWrite(user, pupil.id);
        const a = await saveAttachment({ tenantId: pupil.tenantId, pupilId: pupil.id, kind, ownerId: c.id, filename, bytes, uploadedById: user.id, caption });
        await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FILE_UPLOADED", entityType: "Attachment", entityId: a.id, after: { kind, fileType: a.fileType } });
        if (isParentPool(user.role)) await notifyApprovers(pupil.tenantId, pupil.id);
        return NextResponse.json({ attachment: { id: a.id } });
      }
      if (kind === "MEDIA") {
        // K7: staff add media only while the family's consent is in place.
        if (isParentPool(user.role)) throw new AuthzError("FORBIDDEN", 403);
        const pupil = await requirePupilAccess(user, String(form.get("pupilId") || ""), "record");
        const consent = await currentConsent(pupil.id, MEDIA_CONSENT);
        if (!consent?.granted) throw new AuthzError("NO_MEDIA_CONSENT", 403);
        let sensitivity;
        try {
          sensitivity = chooseSensitivity(form.get("sensitivity"), defaultSensitivity(user.role, "media"));
        } catch {
          throw new AuthzError("INVALID_SENSITIVITY", 400);
        }
        const a = await saveAttachment({ tenantId: pupil.tenantId, pupilId: pupil.id, kind, filename, bytes, uploadedById: user.id, caption, consentId: consent.id, sensitivity });
        const links = await planLinks(form, pupil.id);
        if (links) await prisma.attachment.update({ where: { id: a.id }, data: links });
        await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FILE_UPLOADED", entityType: "Attachment", entityId: a.id, after: { kind, fileType: a.fileType } });
        return NextResponse.json({ attachment: { id: a.id } });
      }
      if (kind === "EVIDENCE") {
        // T21: typed evidence for the request and advice. Families (full access) and school staff add it.
        const pupilId = String(form.get("pupilId") || "");
        const pupil = await requirePupilAccess(user, pupilId, isParentPool(user.role) ? "read" : "record");
        await requireFamilyWrite(user, pupil.id);
        const meta = evidenceMeta(form);
        // 360 feedback (video 11): the graduated approach item this evidences; the cycle must be this child's.
        let graduatedRef: string | null = null;
        if (form.get("graduatedRef")) {
          const ref = parseGraduatedRef(form.get("graduatedRef"));
          const c = ref ? await prisma.graduatedCycle.findUnique({ where: { id: ref.cycleId } }) : null;
          if (!ref || !c || c.pupilId !== pupil.id) throw new AuthzError("INVALID_GRADUATED_REF", 400);
          graduatedRef = ref.part ? `${ref.cycleId}:${ref.part}` : ref.cycleId;
        }
        let sensitivity;
        try {
          sensitivity = chooseSensitivity(form.get("sensitivity"), defaultSensitivity(user.role, "report"));
        } catch {
          throw new AuthzError("INVALID_SENSITIVITY", 400);
        }
        const a = await saveAttachment({ tenantId: pupil.tenantId, pupilId: pupil.id, kind, filename, bytes, uploadedById: user.id, caption, sensitivity, meta });
        const links = await planLinks(form, pupil.id);
        if (links) await prisma.attachment.update({ where: { id: a.id }, data: links });
        if (graduatedRef) await prisma.attachment.update({ where: { id: a.id }, data: { graduatedRef } });
        await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FILE_UPLOADED", entityType: "Attachment", entityId: a.id, after: { kind, fileType: a.fileType, docType: meta.docType, thirdParty: meta.thirdParty, graduatedRef } });
        return NextResponse.json({ attachment: { id: a.id, possiblyOutOfDate: possiblyOutOfDate(meta.reportDate) } });
      }
      throw new AuthzError("INVALID_KIND", 400);
    } catch (e) {
      if (e instanceof UploadError) throw new AuthzError(e.code, e.status);
      throw e;
    }
  });
}
