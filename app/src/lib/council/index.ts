import type { Prisma, Role } from "@prisma/client";
import { prisma } from "../db";
import type { SessionUser } from "../auth";
import { writeAudit } from "../audit";
import { AuthzError, requireReviewPackAccess } from "../authz";
import { issueAmendment } from "../plan-vault";
import { recordLaDecision } from "../review-decision";
import { computeAppealDeadline } from "../reviews";
import { COUNCIL_MODE_SETTING, DEFAULT_COUNCIL_MODE, isCouncilMode, type CouncilEventKind, type CouncilMode } from "./modes";

export * from "./modes";

/**
 * X1: one interface for every council-side event. Callers ask `councilFor(pupilId)` for the gateway of the
 * pupil's LA and call it; they never need to know which implementation runs. Each implementation ends in
 * `recordCouncilEvent`, so every event is stored and audited the same way (action COUNCIL_<KIND>).
 *
 *  native        eSEND's own council screens: today's amendment (J1 to J6), decision letter (I6) and
 *                review decision (O8), unchanged.
 *  integrated    the council's own system. The connector (X2 to X7) is held until a pilot LA is chosen, so
 *                council actions from eSEND screens are refused with COUNCIL_INTEGRATED.
 *  off-platform  the council is not on eSEND. Council screens are refused with COUNCIL_OFF_PLATFORM;
 *                schools and families record what the council did (recordReported).
 */
export type CouncilEventInput = {
  kind: CouncilEventKind;
  pupilId: string;
  schoolId: string;
  entityType: string;
  entityId?: string | null;
  detail?: Record<string, unknown>;
  actor?: { id: string; role: Role } | null;
  occurredAt?: Date;
  source?: "LA_SCREEN" | "CONNECTOR" | "RECORDED_BY_SCHOOL" | "RECORDED_BY_FAMILY";
};

export type AmendmentInput = Parameters<typeof issueAmendment>[0];

export interface CouncilGateway {
  mode: CouncilMode;
  laId: string | null;
  /** J1 to J6: issue an amendment as a new plan version. */
  issueAmendment(input: AmendmentInput, schoolId: string): Promise<Awaited<ReturnType<typeof issueAmendment>>>;
  /** O8: the LA's decision after an annual review. */
  reviewDecision(user: SessionUser, packId: string, body: Record<string, unknown>): ReturnType<typeof recordLaDecision>;
  /** I6: the date on the decision letter, from which the appeal date follows. */
  decisionLetter(user: SessionUser, pack: { id: string; pupilId: string; tenantId: string }, date: Date): Promise<Prisma.ReviewPackGetPayload<object>>;
  /** Any other council event that eSEND learns of (request received, decision to assess, and so on). */
  record(input: CouncilEventInput): Promise<{ id: string }>;
}

/** The LA a school belongs to (null for a school with no LA set). */
export async function laIdForSchool(schoolId: string) {
  const school = await prisma.organisation.findUnique({ where: { id: schoolId } });
  return school?.laId ?? null;
}

/** X5: the LA's mode. NATIVE unless the platform admin set otherwise. */
export async function councilMode(laId: string | null | undefined): Promise<CouncilMode> {
  if (!laId) return DEFAULT_COUNCIL_MODE;
  const row = await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: laId, key: COUNCIL_MODE_SETTING } } });
  return isCouncilMode(row?.value) ? row.value : DEFAULT_COUNCIL_MODE;
}

export async function councilModeForPupil(pupilId: string) {
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } });
  const laId = await laIdForSchool(pupil.tenantId);
  return { laId, mode: await councilMode(laId), schoolId: pupil.tenantId };
}

/** Store and audit one council event. Every implementation ends here (X1: audited the same way). */
export async function recordCouncilEvent(mode: CouncilMode, laId: string | null, input: CouncilEventInput) {
  const occurredAt = input.occurredAt ?? new Date();
  const source = input.source ?? (mode === "NATIVE" ? "LA_SCREEN" : mode === "INTEGRATED" ? "CONNECTOR" : "RECORDED_BY_SCHOOL");
  const row = await prisma.councilEvent.create({
    data: {
      laId,
      pupilId: input.pupilId,
      schoolId: input.schoolId,
      kind: input.kind,
      implementation: mode,
      source,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      detailJson: (input.detail ?? {}) as Prisma.InputJsonValue,
      actorId: input.actor?.id ?? null,
      occurredAt,
    },
  });
  await writeAudit({
    tenantId: input.schoolId,
    actorId: input.actor?.id ?? null,
    actorRole: input.actor?.role ?? null,
    action: `COUNCIL_${input.kind}`,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    after: { councilEventId: row.id, implementation: mode, source, laId, occurredAt, ...(input.detail ?? {}) },
  });
  return { id: row.id as string };
}

function nativeGateway(laId: string | null): CouncilGateway {
  const mode: CouncilMode = "NATIVE";
  return {
    mode,
    laId,
    async issueAmendment(input, schoolId) {
      const version = await issueAmendment(input);
      await recordCouncilEvent(mode, laId, {
        kind: "PLAN_AMENDED",
        pupilId: input.pupilId,
        schoolId,
        entityType: "EhcpVersion",
        entityId: version.id,
        detail: { versionNumber: version.versionNumber, authorityRef: input.authorityRef ?? null },
        actor: { id: input.actorId, role: input.actorRole },
      });
      return version;
    },
    async reviewDecision(user, packId, body) {
      const pack = await recordLaDecision(user, packId, body);
      await recordCouncilEvent(mode, laId, {
        kind: pack.laDecision === "CEASE" ? "CEASE" : "REVIEW_DECISION",
        pupilId: pack.pupilId,
        schoolId: pack.tenantId,
        entityType: "ReviewPack",
        entityId: pack.id,
        detail: { decision: pack.laDecision, letterDate: pack.decisionLetterDate, amendmentDraftId: pack.amendmentDraftId },
        actor: user,
      });
      return pack;
    },
    async decisionLetter(user, pack, date) {
      const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { decisionLetterDate: date, appealDeadline: computeAppealDeadline(date) } });
      const source = user.role === "LA_USER" || user.role === "LA_ADMIN" ? "LA_SCREEN" : "RECORDED_BY_SCHOOL";
      await recordCouncilEvent(mode, laId, { kind: "DECISION_LETTER", pupilId: pack.pupilId, schoolId: pack.tenantId, entityType: "ReviewPack", entityId: pack.id, detail: { letterDate: date }, actor: user, source });
      return updated;
    },
    record: (input) => recordCouncilEvent(mode, laId, input),
  };
}

/** Option B and C share this: eSEND's council screens are off; events are only recorded as they arrive. */
function outsideGateway(mode: "INTEGRATED" | "OFF_PLATFORM", laId: string | null): CouncilGateway {
  const refuse = () => {
    throw new AuthzError(mode === "INTEGRATED" ? "COUNCIL_INTEGRATED" : "COUNCIL_OFF_PLATFORM", 409);
  };
  return {
    mode,
    laId,
    issueAmendment: async () => refuse(),
    async reviewDecision(user, packId) {
      await requireReviewPackAccess(user, packId, "plan");
      return refuse();
    },
    // The decision letter date can still be recorded by the school from the letter it received (I6).
    async decisionLetter(user, pack, date) {
      const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { decisionLetterDate: date, appealDeadline: computeAppealDeadline(date) } });
      await recordCouncilEvent(mode, laId, { kind: "DECISION_LETTER", pupilId: pack.pupilId, schoolId: pack.tenantId, entityType: "ReviewPack", entityId: pack.id, detail: { letterDate: date }, actor: user, source: mode === "INTEGRATED" ? "CONNECTOR" : "RECORDED_BY_SCHOOL" });
      return updated;
    },
    record: (input) => recordCouncilEvent(mode, laId, input),
  };
}

export function gatewayFor(mode: CouncilMode, laId: string | null): CouncilGateway {
  return mode === "NATIVE" ? nativeGateway(laId) : outsideGateway(mode, laId);
}

/** The council gateway for this pupil's LA. */
export async function councilFor(pupilId: string): Promise<CouncilGateway> {
  const { laId, mode } = await councilModeForPupil(pupilId);
  return gatewayFor(mode, laId);
}
