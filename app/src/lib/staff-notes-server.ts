import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError, requirePupilAccess } from "./authz";
import { cleanText } from "./input";
import { notify } from "./notify";

export type NoteKind = "delivery" | "observation";

/**
 * 360 feedback (videos 3 and 4): the SENCo can correct, rewrite or remove any note written about a pupil at
 * their school, before or after approval, instead of only sending it back. Every change keeps the earlier
 * wording in the record's history, needs a reason, is audited, and the author is told.
 */
async function loadNote(actor: SessionUser, kind: NoteKind, id: string) {
  if (actor.role !== "SENCO" || !actor.organisationId) throw new AuthzError("SENCO_ONLY", 403);
  const rec = kind === "delivery" ? await prisma.deliveryRecord.findUnique({ where: { id } }) : await prisma.observation.findUnique({ where: { id } });
  if (!rec) throw new AuthzError("NOT_FOUND", 404);
  const pupil = await requirePupilAccess(actor, rec.pupilId, "home");
  if (pupil.tenantId !== actor.organisationId) throw new AuthzError("NOT_FOUND", 404);
  if (rec.approvalStatus === "WITHDRAWN") throw new AuthzError("ALREADY_REMOVED", 409);
  return { rec, pupil };
}

/** Rewrite the note. With `approve`, it is approved at the same time (the SENCo has just read it). */
export async function sencoEditNote(actor: SessionUser, kind: NoteKind, id: string, input: { text: unknown; why: unknown; approve?: boolean }) {
  const { rec, pupil } = await loadNote(actor, kind, id);
  const text = cleanText(input.text, 8000);
  if (!text) throw new AuthzError("TEXT_REQUIRED", 400);
  const why = cleanText(input.why, 500) || "Edited by the SENCo";
  const snapshot = JSON.parse(JSON.stringify(rec));
  const status = input.approve ? "APPROVED" : rec.approvalStatus === "RETURNED" || rec.approvalStatus === "REJECTED" ? "SUBMITTED" : rec.approvalStatus;
  if (kind === "delivery") {
    await prisma.recordHistory.create({ data: { deliveryRecordId: rec.id, version: rec.version, snapshotJson: snapshot, editedById: actor.id, comment: `SENCo edit: ${why}` } });
    await prisma.deliveryRecord.update({ where: { id: rec.id }, data: { note: text, version: rec.version + 1, approvalStatus: status } });
  } else {
    await prisma.recordHistory.create({ data: { observationId: rec.id, version: rec.version, snapshotJson: snapshot, editedById: actor.id, comment: `SENCo edit: ${why}` } });
    await prisma.observation.update({ where: { id: rec.id }, data: { body: text, version: rec.version + 1, approvalStatus: status } });
  }
  await writeAudit({ tenantId: pupil.tenantId, actorId: actor.id, actorRole: actor.role, action: "NOTE_EDITED_BY_SENCO", entityType: kind === "delivery" ? "DeliveryRecord" : "Observation", entityId: rec.id, after: { why, approved: Boolean(input.approve) } });
  if (rec.authorId !== actor.id) await notify([rec.authorId], "approval", "The SENCo has edited one of your notes", `/app/pupils/${pupil.id}`);
  return { id: rec.id, approvalStatus: status };
}

/** Remove the note. The record is withdrawn (kept in history for the audit trail), never hard-deleted. */
export async function sencoRemoveNote(actor: SessionUser, kind: NoteKind, id: string, whyInput: unknown) {
  const { rec, pupil } = await loadNote(actor, kind, id);
  const why = cleanText(whyInput, 500);
  if (!why) throw new AuthzError("REASON_REQUIRED", 400);
  const snapshot = JSON.parse(JSON.stringify(rec));
  if (kind === "delivery") {
    // The session itself still happened: only the note goes. The delivery status stays.
    await prisma.recordHistory.create({ data: { deliveryRecordId: rec.id, version: rec.version, snapshotJson: snapshot, editedById: actor.id, comment: `Note removed by the SENCo: ${why}` } });
    await prisma.deliveryRecord.update({ where: { id: rec.id }, data: { note: null, version: rec.version + 1, approvalStatus: rec.approvalStatus === "SUBMITTED" ? "APPROVED" : rec.approvalStatus } });
  } else {
    await prisma.recordHistory.create({ data: { observationId: rec.id, version: rec.version, snapshotJson: snapshot, editedById: actor.id, comment: `Removed by the SENCo: ${why}` } });
    await prisma.observation.update({ where: { id: rec.id }, data: { approvalStatus: "WITHDRAWN", version: rec.version + 1 } });
  }
  await writeAudit({ tenantId: pupil.tenantId, actorId: actor.id, actorRole: actor.role, action: "NOTE_REMOVED_BY_SENCO", entityType: kind === "delivery" ? "DeliveryRecord" : "Observation", entityId: rec.id, after: { why } });
  if (rec.authorId !== actor.id) await notify([rec.authorId], "approval", "The SENCo has removed one of your notes", `/app/pupils/${pupil.id}`);
  return { id: rec.id, removed: true };
}
