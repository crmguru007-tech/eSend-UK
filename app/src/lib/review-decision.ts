import { isAfter } from "date-fns";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { AuthzError, mayDecide, requireReviewPackAccess } from "./authz";
import { cleanText } from "./input";
import { writeAudit } from "./audit";
import { notify } from "./notify";
import { computeAppealDeadline } from "./reviews";
import { RECOMMENDATIONS, type MeetingRecord, type Recommendation } from "./review-cycle";

/**
 * O8: the LA's decision after an annual review. Only LA officers with decision rights for the pupil's LA
 * may record it: the Decide permission, granted by the LA admin separately from Amend (V11).
 *  - maintain and cease carry appeal rights, so the neutral appeal date is shown from the letter date;
 *  - amend opens an amendment draft for the LA, seeded with the changes the review proposed;
 *  - cease is recorded; the ceasing process itself (P4) is the LA's own until it is built.
 * The family and the school's review leads are told at once (decisions are urgent alerts, S1).
 */
export async function recordLaDecision(user: SessionUser, packId: string, body: Record<string, unknown>) {
  if (user.role !== "LA_USER" && user.role !== "LA_ADMIN") throw new AuthzError("FORBIDDEN", 403);
  if (!(await mayDecide(user))) throw new AuthzError("DECIDE_FORBIDDEN", 403);
  const { pack, pupil } = await requireReviewPackAccess(user, packId, "plan");
  if (!pack.heldAt || !pack.meetingRecordJson) throw new AuthzError("MEETING_NOT_RECORDED", 409);
  if (pack.laDecision) throw new AuthzError("ALREADY_DECIDED", 409);
  const decision = String(body.decision ?? "") as Recommendation;
  if (!RECOMMENDATIONS.includes(decision)) throw new AuthzError("INVALID_DECISION", 400);
  const note = body.note == null || body.note === "" ? null : cleanText(body.note, 2000);
  if (note === null && body.note) throw new AuthzError("INVALID_NOTE", 400);
  const now = new Date();
  const letterDate = typeof body.letterDate === "string" && body.letterDate ? new Date(body.letterDate) : now;
  if (Number.isNaN(letterDate.getTime()) || isAfter(letterDate, now)) throw new AuthzError("INVALID_LETTER_DATE", 400);

  const appeal = decision === "AMEND" ? null : computeAppealDeadline(letterDate);
  const updated = await prisma.reviewPack.update({
    where: { id: pack.id },
    data: { laDecision: decision, laDecisionAt: now, laDecisionById: user.id, laDecisionNote: note, decisionLetterDate: letterDate, appealDeadline: appeal },
  });

  let draftId: string | null = null;
  if (decision === "AMEND") {
    const current = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
    if (current) {
      const record = pack.meetingRecordJson as unknown as MeetingRecord;
      const proposed = (record.amendments ?? []).map((a) => `Section ${a.section}: ${a.proposed} (reason: ${a.reason})`).join("\n");
      const existing = await prisma.planAmendmentDraft.findFirst({ where: { pupilId: pupil.id, status: "DRAFT" } });
      const draft =
        existing ??
        (await prisma.planAmendmentDraft.create({
          data: {
            pupilId: pupil.id,
            tenantId: pupil.tenantId,
            basedOnVersionId: current.id,
            changesJson: [] as unknown as Prisma.InputJsonValue,
            reason: `Following the annual review held ${pack.heldAt.toISOString().slice(0, 10)}.${proposed ? `\nChanges the review proposed:\n${proposed}` : ""}`.slice(0, 2000),
            status: "DRAFT",
            createdById: user.id,
          },
        }));
      draftId = draft.id;
    }
  }

  await writeAudit({
    tenantId: pupil.tenantId,
    actorId: user.id,
    actorRole: user.role,
    action: "REVIEW_LA_DECISION",
    entityType: "ReviewPack",
    entityId: pack.id,
    before: { recommendation: pack.recommendation },
    after: { decision, letterDate, note, amendmentDraftId: draftId },
  });

  const [parents, leads] = await Promise.all([
    prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id } }),
    prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: { in: ["SENCO", "HEADTEACHER"] }, accessRevokedAt: null } }),
  ]);
  await notify([...parents.map((p) => p.parentUserId), ...leads.map((u) => u.id)], "decision", "A decision has been made after a review", `/app/pupils/${pupil.id}`);
  return { ...updated, amendmentDraftId: draftId };
}
