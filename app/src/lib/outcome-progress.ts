import type { Pupil } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { isParentPool } from "./rbac";
import { ratingLabel } from "./ratings";

/**
 * N10 to N13: steps towards outcomes, the child's own view beside adults' ratings, progress over time and
 * preparing-for-adulthood tags. All school records: the plan's outcome wording is never changed.
 * PfA tags follow the SEND Code of Practice 2015, chapter 8 (from Year 9, reviews must cover employment,
 * independent living, community participation and health).
 */
export { PFA_TAGS, PFA_LABELS, STEP_STATUSES, pfaDue } from "./outcome-progress-labels";

/** N12: each outcome's ratings over time at this viewer's level, with steps and the child's own views. */
export async function outcomeProgress(user: SessionUser, pupil: Pupil, planVersionId: string) {
  const family = isParentPool(user.role);
  const outcomes = await prisma.outcome.findMany({ where: { pupilId: pupil.id, planVersionId } });
  if (!outcomes.length) return [];
  const ids = outcomes.map((o) => o.id);
  const [ratings, steps, voices] = await Promise.all([
    prisma.outcomeRating.findMany({ where: { outcomeId: { in: ids } } }),
    prisma.outcomeStep.findMany({ where: { outcomeId: { in: ids } } }),
    prisma.pupilVoice.findMany({ where: { pupilId: pupil.id, outcomeId: { in: ids } } }),
  ]);
  return outcomes.map((o) => ({
    id: o.id,
    itemRef: o.itemRef,
    wording: o.wording,
    pfaTags: (o.pfaTagsJson as string[] | null) ?? [],
    ratings: ratings
      .filter((r) => r.outcomeId === o.id && (family ? r.status === "APPROVED" : r.status !== "REJECTED" && r.status !== "WITHDRAWN"))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((r) => ({ id: r.id, at: r.createdAt, rating: r.rating, label: ratingLabel(r.rating), evidenceRef: r.evidenceRef, stepId: r.stepId, status: r.status })),
    steps: steps.filter((s) => s.outcomeId === o.id).sort((a, b) => a.position - b.position),
    childViews: voices
      .filter((v) => v.outcomeId === o.id && (family ? v.approvalStatus === "APPROVED" || v.approvalStatus === "AUTO_PUBLISHED" : true))
      .map((v) => ({ id: v.id, at: v.createdAt, body: v.body, method: v.method, helpedBy: v.helpedBy, pupilAgrees: v.pupilAgrees })),
  }));
}
