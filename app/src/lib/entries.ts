import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError, requirePupilAccess } from "./authz";
import { isParentPool } from "./rbac";

export type EntryKind = "delivery" | "observation" | "comment";
export const ENTRY_KINDS: EntryKind[] = ["delivery", "observation", "comment"];

/** A detached JSON copy, so later updates never alter a stored snapshot. */
const snapshot = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

type Entry = { id: string; pupilId: string | null; tenantId: string; authorId: string; approvalStatus: string; withdrawn: boolean };

async function load(kind: EntryKind, id: string): Promise<Entry | null> {
  if (kind === "delivery") {
    const r = await prisma.deliveryRecord.findUnique({ where: { id } });
    return r && { id: r.id, pupilId: r.pupilId, tenantId: r.tenantId, authorId: r.authorId, approvalStatus: r.approvalStatus, withdrawn: r.approvalStatus === "WITHDRAWN" };
  }
  if (kind === "observation") {
    const r = await prisma.observation.findUnique({ where: { id } });
    return r && { id: r.id, pupilId: r.pupilId, tenantId: r.tenantId, authorId: r.authorId, approvalStatus: r.approvalStatus, withdrawn: r.approvalStatus === "WITHDRAWN" };
  }
  const r = await prisma.comment.findUnique({ where: { id } });
  return r && { id: r.id, pupilId: r.pupilId, tenantId: r.tenantId, authorId: r.authorId, approvalStatus: r.approvalStatus, withdrawn: Boolean(r.withdrawnAt) };
}

/** The entry, if `user` may act on it: its author, or (for withdrawal) the home school's SENCo. */
async function authorise(user: SessionUser, kind: EntryKind, id: string, allowSenco: boolean) {
  const entry = typeof id === "string" && id ? await load(kind, id) : null;
  if (!entry || !entry.pupilId) throw new AuthzError("NOT_FOUND", 404);
  await requirePupilAccess(user, entry.pupilId, isParentPool(user.role) ? "read" : "record");
  const own = entry.authorId === user.id;
  const senco = allowSenco && user.role === "SENCO" && user.organisationId === entry.tenantId;
  if (!own && !senco) throw new AuthzError("NOT_AUTHOR", 403);
  if (entry.withdrawn) throw new AuthzError("ALREADY_WITHDRAWN", 409);
  return entry;
}

/**
 * Withdraw a published or pending entry with a reason instead of deleting it (E4).
 * The record stays, marked WITHDRAWN, so the trail is intact; families stop seeing it.
 */
/**
 * Q15: "entered in error" (wrong pupil, wrong date, duplicate) is a withdrawal with its own label. The entry
 * is hidden from normal views but kept, with its history, until the record's retention date.
 */
export async function withdrawEntry(user: SessionUser, kind: EntryKind, id: string, reason: string, enteredInError = false) {
  const label = enteredInError ? "Entered in error" : "Withdrawn";
  const entry = await authorise(user, kind, id, true);
  if (kind === "comment") {
    await prisma.comment.update({ where: { id }, data: { withdrawnAt: new Date() } });
  } else {
    const current =
      kind === "delivery"
        ? await prisma.deliveryRecord.findUniqueOrThrow({ where: { id } })
        : await prisma.observation.findUniqueOrThrow({ where: { id } });
    const version = current.version + 1;
    const data = { approvalStatus: "WITHDRAWN" as const, version };
    if (kind === "delivery") await prisma.deliveryRecord.update({ where: { id }, data });
    else await prisma.observation.update({ where: { id }, data });
    await prisma.recordHistory.create({
      data: {
        ...(kind === "delivery" ? { deliveryRecordId: id } : { observationId: id }),
        version,
        snapshotJson: snapshot({ ...current, approvalStatus: "WITHDRAWN" }),
        editedById: user.id,
        comment: `${label}: ${reason}`,
      },
    });
  }
  await writeAudit({
    tenantId: entry.tenantId,
    actorId: user.id,
    actorRole: user.role,
    action: enteredInError ? "ENTRY_ENTERED_IN_ERROR" : "ENTRY_WITHDRAWN",
    entityType: kind,
    entityId: id,
    before: { approvalStatus: entry.approvalStatus },
    after: { approvalStatus: "WITHDRAWN", reason, enteredInError },
  });
}

/**
 * The author edits their own observation (D4). Every earlier wording is kept in RecordHistory,
 * and an edited entry goes back to the SENCo for approval before anyone else sees the change.
 */
export async function editObservation(user: SessionUser, id: string, body: string, why?: string) {
  const entry = await authorise(user, "observation", id, false);
  const current = await prisma.observation.findUniqueOrThrow({ where: { id } });
  if (!(await prisma.recordHistory.findFirst({ where: { observationId: id } }))) {
    // Observations created before history existed: keep the original wording first.
    await prisma.recordHistory.create({
      data: { observationId: id, version: current.version, snapshotJson: snapshot(current), editedById: current.authorId },
    });
  }
  const version = current.version + 1;
  const updated = await prisma.observation.update({
    where: { id },
    data: { body, version, approvalStatus: "SUBMITTED" },
  });
  await prisma.recordHistory.create({
    data: { observationId: id, version, snapshotJson: snapshot(updated), editedById: user.id, comment: why },
  });
  await writeAudit({
    tenantId: entry.tenantId,
    actorId: user.id,
    actorRole: user.role,
    action: "OBSERVATION_EDITED",
    entityType: "observation",
    entityId: id,
    before: { version: current.version, approvalStatus: current.approvalStatus },
    after: { version, approvalStatus: "SUBMITTED" },
  });
  return updated;
}

/** Earlier versions of an entry, newest first, for anyone who may record on the pupil. */
export async function entryHistory(user: SessionUser, kind: EntryKind, id: string) {
  const entry = await load(kind, id);
  if (!entry || !entry.pupilId) throw new AuthzError("NOT_FOUND", 404);
  if (isParentPool(user.role)) throw new AuthzError("FORBIDDEN", 403);
  await requirePupilAccess(user, entry.pupilId, "record");
  if (kind === "comment") return [];
  const rows = await prisma.recordHistory.findMany({
    where: kind === "delivery" ? { deliveryRecordId: id } : { observationId: id },
  });
  return rows.sort((a, b) => b.version - a.version);
}
