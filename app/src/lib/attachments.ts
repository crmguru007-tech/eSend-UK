import { prisma } from "./db";
import { REQUEST_CONSENT_PURPOSES } from "./request-rules";
import { scanUpload, sniffType, storeUpload } from "./storage";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MEDIA_CONSENT = "MEDIA_RECORD";
/** Consent purposes a family can give or withdraw (K7). Wording is a placeholder until the school's own is agreed. */
export const CONSENT_PURPOSES: Record<string, string> = {
  [MEDIA_CONSENT]: "Photos and samples of work may be kept on my child's eSEND record and seen by the staff who support them",
  MEDIA_SHARE_LA: "Those photos and samples may be included in review packs sent to the local authority",
  // Q2: without this, the school sees only a summary of mental health notes from health services.
  MENTAL_HEALTH_DETAIL_TO_SCHOOL: "The school's SENCo and headteacher may read mental health and therapy notes in full, not only a summary",
  // T6: the request for assessment, per purpose and per named service (APP-04).
  ...REQUEST_CONSENT_PURPOSES,
};
const ALLOWED: Record<string, string[]> = { REVIEW_CONTRIBUTION: ["pdf", "docx", "png", "jpeg"], MEDIA: ["png", "jpeg"], EVIDENCE: ["pdf", "docx", "png", "jpeg"], LA_LETTER: ["pdf", "docx", "png", "jpeg"], ADVICE: ["pdf", "docx"] };
export type AttachmentKind = "REVIEW_CONTRIBUTION" | "MEDIA" | "EVIDENCE" | "LA_LETTER" | "ADVICE";

export class UploadError extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

/** The most recent consent decision for a purpose, or null if never asked. */
export async function currentConsent(pupilId: string, purpose: string) {
  const rows = await prisma.consentRecord.findMany({ where: { pupilId, purpose } });
  const latest = rows.sort((a, b) => (b.withdrawnAt ?? b.grantedAt ?? new Date(0)).getTime() - (a.withdrawnAt ?? a.grantedAt ?? new Date(0)).getTime())[0];
  return latest ?? null;
}

export async function saveAttachment(params: {
  tenantId: string;
  pupilId: string;
  kind: AttachmentKind;
  ownerId?: string | null;
  filename: string;
  bytes: Buffer;
  uploadedById: string;
  caption?: string | null;
  consentId?: string | null;
  sensitivity?: string;
  /** T21 metadata */
  meta?: { docType?: string | null; authorName?: string | null; reportDate?: Date | null; consentPurpose?: string | null; needArea?: string | null; thirdParty?: boolean };
}) {
  if (!params.bytes.length) throw new UploadError("EMPTY_FILE");
  if (params.bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("FILE_TOO_LARGE", 413);
  const type = sniffType(params.bytes);
  if (!type || !ALLOWED[params.kind].includes(type)) throw new UploadError("FILE_TYPE_NOT_ALLOWED", 415);
  const scan = await scanUpload(params.bytes);
  if (!scan.clean) throw new UploadError(scan.verdict === "infected" ? "MALWARE" : "SCANNER_UNAVAILABLE", scan.verdict === "infected" ? 422 : 503);
  const stored = await storeUpload({ tenantId: params.tenantId, pupilId: params.pupilId, kind: params.kind, filename: params.filename, bytes: params.bytes });
  return prisma.attachment.create({
    data: {
      tenantId: params.tenantId,
      pupilId: params.pupilId,
      kind: params.kind,
      ownerId: params.ownerId ?? null,
      filename: params.filename.slice(0, 200),
      fileType: type,
      sizeBytes: params.bytes.length,
      storageKey: stored.key,
      checksum: stored.checksumSha256,
      scanEngine: scan.engine,
      uploadedById: params.uploadedById,
      caption: params.caption ?? null,
      consentId: params.consentId ?? null,
      sensitivity: params.sensitivity ?? "S1",
      hiddenAt: null,
      ...(params.meta
        ? {
            docType: params.meta.docType ?? null,
            authorName: params.meta.authorName ?? null,
            reportDate: params.meta.reportDate ?? null,
            consentPurpose: params.meta.consentPurpose ?? null,
            needArea: params.meta.needArea ?? null,
            thirdParty: params.meta.thirdParty ?? false,
          }
        : {}),
    },
  });
}

/** Withdrawing media consent hides the pupil's media at once; the files are then due for deletion (K9). */
export async function hideMediaForWithdrawnConsent(pupilId: string) {
  const r = await prisma.attachment.updateMany({ where: { pupilId, kind: "MEDIA", hiddenAt: null }, data: { hiddenAt: new Date() } });
  return r.count;
}
