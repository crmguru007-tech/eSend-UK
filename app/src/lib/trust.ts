import { CONFIDENTIAL_FOOTER } from "./review-export";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { Role } from "@prisma/client";
import { addDays } from "date-fns";
import { getSettings } from "./settings";
import type { ConcernType } from "./concerns";

export async function raiseConcern(params: {
  pupilId: string;
  tenantId: string;
  raisedById: string;
  type: ConcernType;
  body: string;
  targetType?: string;
  targetId?: string;
}) {
  const settings = await getSettings(params.tenantId);
  const concern = await prisma.concern.create({
    data: {
      pupilId: params.pupilId,
      tenantId: params.tenantId,
      raisedById: params.raisedById,
      type: params.type,
      body: params.body,
      targetType: params.targetType,
      targetId: params.targetId,
      ackDueAt: addDays(new Date(), settings.concernAckDays),
      respondDueAt: addDays(new Date(), settings.concernRespondDays),
      status: "RAISED",
      sensitivity: params.type === "SAFEGUARDING_ROUTE" ? "S4" : "S1",
    },
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.raisedById,
    action: params.type === "SAFEGUARDING_ROUTE" ? "RAISE_CONCERN_DSL" : "CONCERN_RAISED",
    entityType: "Concern",
    entityId: concern.id,
  });
  return concern;
}

export async function escalateConcern(concernId: string, actorId: string, actorRole: Role) {
  const updated = await prisma.concern.update({
    where: { id: concernId },
    data: { escalated: true, legalHold: true, status: "ESCALATED" },
  });
  await writeAudit({
    tenantId: updated.tenantId,
    actorId,
    actorRole,
    action: "CONCERN_ESCALATE_LEGAL_HOLD",
    entityType: "Concern",
    entityId: concernId,
  });
  return updated;
}

async function sarExtras(pupilId: string) {
  const packs = await prisma.reviewPack.findMany({ where: { pupilId } });
  const [requests, contributions, advice, voices, views] = await Promise.all([
    prisma.assessmentRequest.findMany({ where: { pupilId } }),
    packs.length ? prisma.reviewContribution.findMany({ where: { reviewPackId: { in: packs.map((p) => p.id) } } }) : [],
    prisma.adviceVersion.findMany({ where: { pupilId } }),
    prisma.pupilVoice.findMany({ where: { pupilId } }),
    prisma.auditEvent.findMany({ where: { entityId: pupilId, action: "PUPIL_RECORD_VIEWED" } }),
  ]);
  return {
    assessmentRequests: requests,
    reviewPacks: packs,
    reviewContributions: contributions,
    advice,
    pupilViews: voices,
    accessLog: views.map((v) => ({ at: v.createdAt, role: v.actorRole })),
    // U10: private provider notes are still personal data about the child; the DPO redacts as needed.
    providerNotes: await prisma.providerNote.findMany({ where: { pupilId } }),
  };
}

export async function compileSar(pupilId: string) {
  const [pupil, plans, deliveries, observations, comments, reports, audit] = await Promise.all([
    prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } }),
    prisma.ehcpVersion.findMany({ where: { pupilId } }),
    prisma.deliveryRecord.findMany({ where: { pupilId } }),
    prisma.observation.findMany({ where: { pupilId } }),
    prisma.comment.findMany({ where: { pupilId } }),
    prisma.report.findMany({ where: { pupilId } }),
    prisma.auditEvent.findMany({
      where: { entityId: pupilId },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
  ]);
  return {
    pupil: { id: pupil.id, legalName: pupil.legalName, dob: pupil.dateOfBirth },
    plans,
    deliveries,
    observations,
    comments,
    reports,
    audit,
    // Q22: drafts, review contributions, advice and the access log are part of the record too.
    ...(await sarExtras(pupilId)),
    redactionNote: "Third-party content must be reviewed before disclosure (DP-05).",
    confidentiality: CONFIDENTIAL_FOOTER,
    generatedAt: new Date().toISOString(),
  };
}

export async function recordConsent(params: {
  pupilId: string;
  tenantId: string;
  purpose: string;
  granted: boolean;
  recordedById: string;
  method?: string | null;
  evidenceNote?: string | null;
}) {
  return prisma.consentRecord.create({
    data: {
      ...params,
      grantedAt: params.granted ? new Date() : null,
      withdrawnAt: params.granted ? null : new Date(),
    },
  });
}

export async function openBreach(params: {
  tenantId: string;
  summary: string;
  actorId: string;
  actorRole: Role;
}) {
  const incident = await prisma.breachIncident.create({
    data: {
      tenantId: params.tenantId,
      summary: params.summary,
      status: "OPEN",
      logJson: { openedBy: params.actorId },
    },
  });
  await writeAudit({
    tenantId: params.tenantId,
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: "BREACH_OPENED",
    entityType: "BreachIncident",
    entityId: incident.id,
  });
  return incident;
}

export async function approveDeletion(params: {
  tenantId: string;
  pupilId?: string;
  scope: string;
  approvedById: string;
  details: unknown;
  legalHoldActive: boolean;
}) {
  if (params.legalHoldActive) {
    throw Object.assign(new Error("LEGAL_HOLD"), { code: "LEGAL_HOLD" });
  }
  return prisma.deletionCertificate.create({
    data: {
      tenantId: params.tenantId,
      pupilId: params.pupilId,
      scope: params.scope,
      approvedById: params.approvedById,
      detailsJson: params.details as object,
    },
  });
}
