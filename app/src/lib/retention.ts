import { createHash } from "crypto";
import { addDays, addYears } from "date-fns";
import { writeAudit } from "./audit";
import { prisma } from "./db";
import { deleteStored } from "./storage";

/**
 * K9 retention. PLACEHOLDER periods until the schedule is agreed (Q16): the whole SEN record is kept until
 * the pupil's date of birth plus RETENTION_YEARS (31 by default, a common basis for SEN files), and only
 * after the pupil has left. A school can set its own number of years. Withdrawn-consent media is due
 * 30 days after it was hidden. Nothing is ever deleted automatically: a person proposes, another approves.
 */
export const DEFAULT_RETENTION_YEARS = 31;
export const WITHDRAWN_MEDIA_DAYS = 30;

/**
 * How long backup copies are kept before they are overwritten (docs/delivery/runbooks/backup-restore.md).
 * A deleted record stays in older backups until they expire, so every deletion certificate says when that is,
 * and a restore replays the deletions made since the backup (replayDeletionsAfterRestore).
 */
export function backupRetentionDays() {
  const n = Number(process.env.BACKUP_RETENTION_DAYS);
  return Number.isFinite(n) && n > 0 && n <= 366 ? Math.floor(n) : 35;
}
export const RECORD_TYPE = "SEN_RECORD";

/**
 * Q19: periods by case outcome, each with a named owner and source. Where more than one applies to a
 * child, the longest wins (UK GDPR Article 5(1)(e) limits keeping data, but deleting a record still
 * needed for an appeal or claim would be worse; a school sets shorter periods once its schedule is agreed).
 */
export const OUTCOME_TYPES = {
  SEN_RECORD: "Any SEN record (default)",
  REQUEST_REFUSED: "Assessment request refused",
  PLAN_NOT_ISSUED: "Assessed, plan not issued",
  PLAN_CEASED: "Plan ceased",
  APPEALED: "Mediation or tribunal appeal",
} as const;
export type OutcomeType = keyof typeof OUTCOME_TYPES;

export async function retentionPolicies(tenantId: string) {
  const rows = await prisma.retentionPolicy.findMany({ where: { tenantId } });
  return (Object.keys(OUTCOME_TYPES) as OutcomeType[]).map((t) => {
    const r = rows.find((x) => x.recordType === t);
    return { recordType: t, label: OUTCOME_TYPES[t], years: r?.retainUntilYears ?? DEFAULT_RETENTION_YEARS, owner: r?.owner ?? null, source: r?.source ?? null, set: Boolean(r) };
  });
}

/** The case outcomes that apply to a child. */
export async function outcomesFor(pupilId: string): Promise<OutcomeType[]> {
  const [letters, ceased, hold] = await Promise.all([
    prisma.laLetter.findMany({ where: { pupilId } }),
    prisma.ehcpVersion.findFirst({ where: { pupilId, status: "CEASED" } }),
    prisma.caseHold.findFirst({ where: { pupilId } }),
  ]);
  const out: OutcomeType[] = ["SEN_RECORD"];
  if (letters.some((l) => l.kind === "DECISION_NOT_ASSESS")) out.push("REQUEST_REFUSED");
  if (letters.some((l) => l.kind === "DECISION_NOT_ISSUE")) out.push("PLAN_NOT_ISSUED");
  if (ceased) out.push("PLAN_CEASED");
  if (hold) out.push("APPEALED");
  return out;
}

export async function retentionYears(tenantId: string) {
  const row = await prisma.retentionPolicy.findFirst({ where: { tenantId, recordType: RECORD_TYPE } });
  return row?.retainUntilYears ?? DEFAULT_RETENTION_YEARS;
}

export async function blockers(pupilId: string) {
  const [held, sar, caseHold] = await Promise.all([
    prisma.concern.findFirst({ where: { pupilId, legalHold: true } }),
    prisma.sarRequest.findFirst({ where: { pupilId, status: "OPEN" } }),
    // P7: mediation or an appeal holds everything about the child.
    prisma.caseHold.findFirst({ where: { pupilId, liftedAt: null } }),
  ]);
  return [...(held || caseHold ? ["LEGAL_HOLD"] : []), ...(sar ? ["OPEN_SUBJECT_ACCESS_REQUEST"] : [])];
}

/** Records due for disposal at a school. Pupils show only once they have left. No names beyond the school's own view. */
export async function dueForDisposal(tenantId: string, now = new Date()) {
  const years = await retentionYears(tenantId);
  const policies = await retentionPolicies(tenantId);
  const left = await prisma.pupil.findMany({ where: { tenantId, status: "LEFT" } });
  const pupils = [];
  for (const p of left) {
    const applies = await outcomesFor(p.id);
    const chosen = policies.filter((x) => applies.includes(x.recordType)).sort((a, b) => b.years - a.years)[0];
    const dueAt = addYears(p.dateOfBirth, chosen?.years ?? years);
    if (dueAt > now) continue;
    pupils.push({ pupilId: p.id, name: p.preferredName || p.legalName, dueAt, basis: chosen?.label ?? OUTCOME_TYPES.SEN_RECORD, blockedBy: await blockers(p.id) });
  }
  const media = await prisma.attachment.count({ where: { tenantId, kind: "MEDIA", hiddenAt: { lte: addDays(now, -WITHDRAWN_MEDIA_DAYS) } } });
  return { years, pupils, withdrawnMedia: media, policies };
}

/** Every table that holds a pupil's record, children before parents, so deletion never breaks a link. */
async function purgePupil(pupilId: string) {
  const counts: Record<string, number> = {};
  const n = (k: string, r: { count: number }) => (counts[k] = r.count);
  const [deliveries, observations, outcomes, packs, plans, files] = await Promise.all([
    prisma.deliveryRecord.findMany({ where: { pupilId }, select: { id: true } }),
    prisma.observation.findMany({ where: { pupilId }, select: { id: true } }),
    prisma.outcome.findMany({ where: { pupilId }, select: { id: true } }),
    prisma.reviewPack.findMany({ where: { pupilId }, select: { id: true } }),
    prisma.ehcpVersion.findMany({ where: { pupilId }, select: { id: true, originalFileKey: true } }),
    prisma.attachment.findMany({ where: { pupilId }, select: { storageKey: true } }),
  ]);
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  await prisma.$transaction(async (tx) => {
    n("recordHistory", await tx.recordHistory.deleteMany({ where: { OR: [{ deliveryRecordId: { in: ids(deliveries) } }, { observationId: { in: ids(observations) } }] } }));
    n("outcomeStep", await tx.outcomeStep.deleteMany({ where: { pupilId } }));
    n("outcomeRating", await tx.outcomeRating.deleteMany({ where: { outcomeId: { in: ids(outcomes) } } }));
    n("reviewContribution", await tx.reviewContribution.deleteMany({ where: { reviewPackId: { in: ids(packs) } } }));
    n("reviewQuestionnaire", await tx.reviewQuestionnaire.deleteMany({ where: { pupilId } }));
    n("councilEvent", await tx.councilEvent.deleteMany({ where: { pupilId } }));
    n("assessmentRequest", await tx.assessmentRequest.deleteMany({ where: { pupilId } }));
    n("sendCase", await tx.sendCase.deleteMany({ where: { pupilId } }));
    n("graduatedCycle", await tx.graduatedCycle.deleteMany({ where: { pupilId } }));
    n("familyView", await tx.familyView.deleteMany({ where: { pupilId } }));
    n("attainmentSummary", await tx.attainmentSummary.deleteMany({ where: { pupilId } }));
    n("laLetter", await tx.laLetter.deleteMany({ where: { pupilId } }));
    n("documentRequest", await tx.documentRequest.deleteMany({ where: { pupilId } }));
    n("secureLink", await tx.secureLink.deleteMany({ where: { pupilId } }));
    n("adviceVersion", await tx.adviceVersion.deleteMany({ where: { pupilId } }));
    n("adviceRequest", await tx.adviceRequest.deleteMany({ where: { pupilId } }));
    n("caseLink", await tx.caseLink.deleteMany({ where: { pupilId } }));
    n("chronologyEntry", await tx.chronologyEntry.deleteMany({ where: { pupilId } }));
    n("planAmendment", await tx.planAmendment.deleteMany({ where: { planVersionId: { in: ids(plans) } } }));
    n("attachment", await tx.attachment.deleteMany({ where: { pupilId } }));
    n("deliveryRecord", await tx.deliveryRecord.deleteMany({ where: { pupilId } }));
    n("expectedSession", await tx.expectedSession.deleteMany({ where: { pupilId } }));
    n("observation", await tx.observation.deleteMany({ where: { pupilId } }));
    n("comment", await tx.comment.deleteMany({ where: { pupilId } }));
    n("report", await tx.report.deleteMany({ where: { pupilId } }));
    n("concern", await tx.concern.deleteMany({ where: { pupilId } }));
    n("actionItem", await tx.actionItem.deleteMany({ where: { pupilId } }));
    n("pupilVoice", await tx.pupilVoice.deleteMany({ where: { pupilId } }));
    n("aboutMeProfile", await tx.aboutMeProfile.deleteMany({ where: { pupilId } }));
    n("consentRecord", await tx.consentRecord.deleteMany({ where: { pupilId } }));
    n("accessBlock", await tx.accessBlock.deleteMany({ where: { pupilId } }));
    n("pupilAssignment", await tx.pupilAssignment.deleteMany({ where: { pupilId } }));
    n("parentPupilLink", await tx.parentPupilLink.deleteMany({ where: { pupilId } }));
    n("dualRegistration", await tx.dualRegistration.deleteMany({ where: { pupilId } }));
    n("reviewPack", await tx.reviewPack.deleteMany({ where: { pupilId } }));
    n("amendmentResponse", await tx.amendmentResponse.deleteMany({ where: { pupilId } }));
    n("amendmentConsultation", await tx.amendmentConsultation.deleteMany({ where: { pupilId } }));
    n("caseHold", await tx.caseHold.deleteMany({ where: { pupilId } }));
    n("breakGlassAccess", await tx.breakGlassAccess.deleteMany({ where: { pupilId } }));
    n("accessChangeRequest", await tx.accessChangeRequest.deleteMany({ where: { pupilId } }));
    n("dataComplaint", await tx.dataComplaint.deleteMany({ where: { pupilId } }));
    n("reviewInvitation", await tx.reviewInvitation.deleteMany({ where: { pupilId } }));
    n("earlyReviewRequest", await tx.earlyReviewRequest.deleteMany({ where: { pupilId } }));
    n("recordHold", await tx.recordHold.deleteMany({ where: { pupilId } }));
    n("safeguardingShare", await tx.safeguardingShare.deleteMany({ where: { pupilId } }));
    n("safeguardingNotification", await tx.safeguardingNotification.deleteMany({ where: { pupilId } }));
    n("supportClaim", await tx.supportClaim.deleteMany({ where: { pupilId } }));
    n("reviewReportComment", await tx.reviewReportComment.deleteMany({ where: { pupilId } }));
    n("providerNote", await tx.providerNote.deleteMany({ where: { pupilId } }));
    n("fullRecordGrant", await tx.fullRecordGrant.deleteMany({ where: { pupilId } }));
    n("planAmendmentDraft", await tx.planAmendmentDraft.deleteMany({ where: { pupilId } }));
    n("sarRequest", await tx.sarRequest.deleteMany({ where: { pupilId } }));
    n("outcome", await tx.outcome.deleteMany({ where: { pupilId } }));
    n("provisionItem", await tx.provisionItem.deleteMany({ where: { pupilId } }));
    n("ehcpVersion", await tx.ehcpVersion.deleteMany({ where: { pupilId } }));
    n("pupil", await tx.pupil.deleteMany({ where: { id: pupilId } }));
  });
  // Files go after the database rows, so a failure above leaves everything as it was.
  for (const key of [...plans.map((p) => p.originalFileKey), ...files.map((f) => f.storageKey)]) if (key) await deleteStored(key);
  return counts;
}

async function purgeWithdrawnMedia(tenantId: string, now: Date) {
  const due = await prisma.attachment.findMany({ where: { tenantId, kind: "MEDIA", hiddenAt: { lte: addDays(now, -WITHDRAWN_MEDIA_DAYS) } } });
  const held = new Set((await prisma.caseHold.findMany({ where: { tenantId, liftedAt: null } })).map((h) => h.pupilId));
  const rows = due.filter((r) => !held.has(r.pupilId));
  await prisma.attachment.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  for (const r of rows) await deleteStored(r.storageKey);
  return { attachment: rows.length };
}

export class RetentionError extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

/**
 * Carry out an approved proposal and issue the certificate. The certificate holds counts, the rule used
 * and who decided, plus a fingerprint of those details; it holds no names or record content.
 */
export async function executeDisposal(requestId: string, approverId: string, now = new Date()) {
  const req = await prisma.disposalRequest.findUnique({ where: { id: requestId } });
  if (!req || req.status !== "PROPOSED") throw new RetentionError("NOT_PENDING", 409);
  if (req.proposedById === approverId) throw new RetentionError("SECOND_PERSON_REQUIRED", 403);
  let counts: Record<string, number>;
  if (req.scope === "PUPIL_RECORD") {
    const pupil = await prisma.pupil.findUnique({ where: { id: req.pupilId ?? "" } });
    if (!pupil || pupil.tenantId !== req.tenantId) throw new RetentionError("NOT_FOUND", 404);
    const years = await retentionYears(req.tenantId);
    if (pupil.status !== "LEFT" || addYears(pupil.dateOfBirth, years) > now) throw new RetentionError("NOT_YET_DUE", 409);
    const blocked = await blockers(pupil.id);
    if (blocked.length) throw new RetentionError(blocked[0], 409);
    counts = await purgePupil(pupil.id);
  } else if (req.scope === "CONTRACT_END") {
    // K11: only after the school has taken its full export, and never past a legal hold or open request.
    const exported = await prisma.auditEvent.findFirst({ where: { tenantId: req.tenantId, action: "SCHOOL_EXPORTED" } });
    if (!exported) throw new RetentionError("EXPORT_FIRST", 409);
    const pupils = await prisma.pupil.findMany({ where: { tenantId: req.tenantId } });
    for (const p of pupils) {
      const blocked = await blockers(p.id);
      if (blocked.length) throw new RetentionError(blocked[0], 409);
    }
    counts = { pupils: pupils.length };
    for (const p of pupils) for (const [k, v] of Object.entries(await purgePupil(p.id))) counts[k] = (counts[k] ?? 0) + v;
    const revoked = await prisma.user.updateMany({ where: { organisationId: req.tenantId, accessRevokedAt: null }, data: { accessRevokedAt: now } });
    counts.accountsClosed = revoked.count;
  } else counts = await purgeWithdrawnMedia(req.tenantId, now);
  const details = {
    scope: req.scope,
    rule:
      req.scope === "PUPIL_RECORD"
        ? `Date of birth + ${await retentionYears(req.tenantId)} years, after leaving`
        : req.scope === "CONTRACT_END"
          ? "End of contract, after the school's full export"
          : `${WITHDRAWN_MEDIA_DAYS} days after consent withdrawn`,
    reason: req.reason,
    proposedById: req.proposedById,
    approvedById: approverId,
    executedAt: now.toISOString(),
    deleted: counts,
    note: "The audit trail of who did what is kept, as it cannot be changed or deleted.",
    backups: `Copies in backups taken before this date are overwritten by ${addDays(now, backupRetentionDays()).toISOString().slice(0, 10)} (backups are kept for ${backupRetentionDays()} days). If a backup is restored before then, this deletion is carried out again before anyone can use the restored copy.`,
    backupsGoneBy: addDays(now, backupRetentionDays()).toISOString(),
  };
  const fingerprint = createHash("sha256").update(JSON.stringify(details)).digest("hex");
  const cert = await prisma.deletionCertificate.create({
    data: { tenantId: req.tenantId, pupilId: req.pupilId, scope: req.scope, approvedById: approverId, detailsJson: { ...details, fingerprint } },
  });
  await prisma.disposalRequest.update({ where: { id: req.id }, data: { status: "DONE", decidedById: approverId, decidedAt: now, certificateId: cert.id } });
  return cert;
}

/**
 * Storage limitation (UK GDPR Article 5(1)(e)) after a restore: a backup taken before a deletion still holds the
 * deleted records. Run this straight after restoring, before the service is opened, with the time the backup was
 * taken. It carries out again every deletion certified since then and logs that it did.
 */
export async function replayDeletionsAfterRestore(backupTakenAt: Date, now = new Date()) {
  const certs = await prisma.deletionCertificate.findMany({ where: { createdAt: { gte: backupTakenAt } }, orderBy: { createdAt: "asc" } });
  const replayed: { certificateId: string; scope: string; deleted: Record<string, number> }[] = [];
  for (const c of certs) {
    let deleted: Record<string, number> = {};
    if (c.scope === "PUPIL_RECORD" && c.pupilId) {
      if (await prisma.pupil.findUnique({ where: { id: c.pupilId } })) deleted = await purgePupil(c.pupilId);
    } else if (c.scope === "CONTRACT_END") {
      const pupils = await prisma.pupil.findMany({ where: { tenantId: c.tenantId } });
      for (const p of pupils) for (const [k, v] of Object.entries(await purgePupil(p.id))) deleted[k] = (deleted[k] ?? 0) + v;
      deleted.accountsClosed = (await prisma.user.updateMany({ where: { organisationId: c.tenantId, accessRevokedAt: null }, data: { accessRevokedAt: now } })).count;
    } else {
      const executedAt = new Date(String((c.detailsJson as Record<string, unknown> | null)?.executedAt ?? c.createdAt.toISOString()));
      deleted = await purgeWithdrawnMedia(c.tenantId, executedAt);
    }
    replayed.push({ certificateId: c.id, scope: c.scope, deleted });
    await writeAudit({ tenantId: c.tenantId, action: "DELETION_REPLAYED_AFTER_RESTORE", entityType: "DeletionCertificate", entityId: c.id, after: { backupTakenAt: backupTakenAt.toISOString(), deleted } });
  }
  return replayed;
}
