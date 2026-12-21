import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { Audience, DeliveryStatus, Role } from "@prisma/client";
import { differenceInCalendarDays, isFuture } from "date-fns";
import { chooseSensitivity, defaultSensitivity } from "./sensitivity";

const BACKDATE_DAYS = 14;

export async function logDelivery(params: {
  expectedSessionId?: string;
  provisionItemId: string;
  pupilId: string;
  tenantId: string;
  planVersionId: string;
  authorId: string;
  authorRole: Role;
  status: DeliveryStatus;
  reason?: string;
  note?: string;
  occurredAt: Date;
  durationMinutes?: number;
  /** N5: group size as delivered. */
  groupSize?: number;
  /** N6: the missed session this one makes up. */
  makesUpSessionId?: string;
  /** U11: recorded by a delegate acting for this person. */
  onBehalfOfUserId?: string;
  audience?: Audience;
  autoPublishSimple?: boolean;
  sensitivity?: unknown;
}) {
  // Q1: health and social care notes default to their own class; authors may narrow, never widen.
  const sensitivity = chooseSensitivity(params.sensitivity, defaultSensitivity(params.authorRole, "observation"));
  if (isFuture(params.occurredAt)) {
    throw Object.assign(new Error("FUTURE_DATE"), { code: "FUTURE_DATE" });
  }
  const age = differenceInCalendarDays(new Date(), params.occurredAt);
  const lateEntry = age > BACKDATE_DAYS;
  if (lateEntry && !params.reason) {
    throw Object.assign(new Error("LATE_REASON_REQUIRED"), { code: "LATE_REASON_REQUIRED" });
  }
  if (["PARTIAL", "MISSED", "CANCELLED", "ALTERED"].includes(params.status) && !params.reason) {
    throw Object.assign(new Error("REASON_REQUIRED"), { code: "REASON_REQUIRED" });
  }

  const simple = !params.note;
  const approvalStatus =
    simple && params.autoPublishSimple !== false ? "AUTO_PUBLISHED" : "SUBMITTED";

  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.deliveryRecord.create({
      data: {
        pupilId: params.pupilId,
        provisionItemId: params.provisionItemId,
        expectedSessionId: params.expectedSessionId,
        tenantId: params.tenantId,
        planVersionId: params.planVersionId,
        authorId: params.authorId,
        authorRole: params.authorRole,
        status: params.status,
        reason: params.reason,
        note: params.note,
        occurredAt: params.occurredAt,
        durationMinutes: params.durationMinutes,
        groupSize: params.groupSize,
        makesUpSessionId: params.makesUpSessionId,
        onBehalfOfUserId: params.onBehalfOfUserId,
        approvalStatus,
        audience: params.audience || "STAFF",
        lateEntry,
        sensitivity,
      },
    });
    if (params.expectedSessionId) {
      await tx.expectedSession.update({
        where: { id: params.expectedSessionId },
        data: { status: params.status },
      });
    }
    await tx.recordHistory.create({
      data: {
        deliveryRecordId: created.id,
        version: 1,
        snapshotJson: created,
        editedById: params.authorId,
      },
    });
    return created;
  });

  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.authorId,
    actorRole: params.authorRole,
    action: "DELIVERY_LOG",
    entityType: "DeliveryRecord",
    entityId: record.id,
    after: { status: params.status, approvalStatus },
  });
  return record;
}

export async function reviewDelivery(params: {
  recordId: string;
  actorId: string;
  actorRole: Role;
  decision: "APPROVE" | "RETURN" | "REJECT" | "EDIT";
  comment?: string;
  note?: string;
}) {
  const existing = await prisma.deliveryRecord.findUniqueOrThrow({ where: { id: params.recordId } });
  if (params.decision === "EDIT" && params.actorId !== existing.authorId && params.actorRole !== "SENCO") {
    throw Object.assign(new Error("FORBIDDEN"), { code: "FORBIDDEN" });
  }
  const nextStatus =
    params.decision === "APPROVE"
      ? "APPROVED"
      : params.decision === "RETURN"
        ? "RETURNED"
        : params.decision === "REJECT"
          ? "REJECTED"
          : existing.approvalStatus;

  const updated = await prisma.deliveryRecord.update({
    where: { id: params.recordId },
    data: {
      approvalStatus: nextStatus,
      note: params.note ?? existing.note,
      version: existing.version + 1,
    },
  });
  await prisma.recordHistory.create({
    data: {
      deliveryRecordId: updated.id,
      version: updated.version,
      snapshotJson: updated,
      editedById: params.actorId,
      comment: params.comment,
    },
  });
  return updated;
}
