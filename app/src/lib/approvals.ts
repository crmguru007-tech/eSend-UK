import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import { ratingLabel } from "./ratings";
import type { SessionUser } from "./auth";
import { AuthzError, PROFESSIONAL_ROLES } from "./authz";
import { isParentPool } from "./rbac";
import { displayName } from "./pupils";
import type { Viewer } from "./sensitivity";
import { mhDetailConsent, readableText } from "./sensitivity-server";
import { canReadStaffNote } from "./staff-notes";

export type QueueKind = "delivery" | "observation" | "comment" | "rating" | "voice";
export type QueueItem = {
  kind: QueueKind;
  id: string;
  pupilId: string;
  pupilName: string;
  authorName: string | null;
  authorRole: Role | null;
  summary: string;
  createdAt: Date;
  /** H5: family, pupil, outside-professional or flagged content is checked first, and needs an explicit check. */
  sensitive: boolean;
  why: string | null;
  /** 360 feedback (video 4): the note's own words, for the SENCo to edit in place. */
  text?: string;
};

const thirdParty = (role: Role | null | undefined) => !!role && (isParentPool(role) || PROFESSIONAL_ROLES.includes(role));

/**
 * Everything waiting for the school's approval, sensitive and third-party content first (H5).
 * With a viewer, sensitivity classes apply (Q1): restricted safeguarding notes are left out for anyone
 * but a safeguarding lead, and other restricted notes show a summary or a "restricted" note.
 */
export async function approvalQueue(tenantId: string, viewer?: Viewer): Promise<QueueItem[]> {
  const pupils = await prisma.pupil.findMany({ where: { tenantId } });
  const ids = pupils.map((p) => p.id);
  const name = new Map(pupils.map((p) => [p.id, displayName(p)]));
  const [deliveries, observations, comments, voices] = await Promise.all([
    prisma.deliveryRecord.findMany({ where: { tenantId, approvalStatus: "SUBMITTED" } }),
    prisma.observation.findMany({ where: { tenantId, approvalStatus: "SUBMITTED" } }),
    prisma.comment.findMany({ where: { tenantId, approvalStatus: "SUBMITTED", withdrawnAt: null } }),
    prisma.pupilVoice.findMany({ where: { tenantId, approvalStatus: "SUBMITTED" } }),
  ]);
  const outcomes = ids.length ? await prisma.outcome.findMany({ where: { pupilId: { in: ids } } }) : [];
  const ratings = outcomes.length
    ? await prisma.outcomeRating.findMany({ where: { outcomeId: { in: outcomes.map((o) => o.id) }, status: "SUBMITTED" } })
    : [];
  const authorIds = [
    ...deliveries.map((d) => d.authorId),
    ...observations.map((o) => o.authorId),
    ...comments.map((c) => c.authorId),
    ...ratings.map((r) => r.proposedById),
    ...voices.map((v) => v.recordedById),
  ].filter(Boolean) as string[];
  const authors = new Map(
    (authorIds.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(authorIds)] } } }) : []).map((u) => [u.id, u])
  );
  const who = (id: string | null) => (id ? authors.get(id) : undefined);
  const items: QueueItem[] = [];
  // 360 feedback (video 3): staff notes go to the SENCo only; nobody else approves (or reads) them.
  const noteReadable = (r: { authorId: string | null; authorRole: Role | null; tenantId: string; sensitivity?: string | null }) => !viewer || canReadStaffNote(viewer, r);
  for (const d of deliveries) {
    if (d.note && !noteReadable(d)) continue;
    const a = who(d.authorId);
    const note = d.note && viewer ? readableText(viewer, { sensitivity: d.sensitivity, authorId: d.authorId, body: d.note }, { pupilTenantId: d.tenantId })?.text ?? "note restricted" : d.note;
    items.push({ kind: "delivery", id: d.id, pupilId: d.pupilId, pupilName: name.get(d.pupilId) ?? "", authorName: a?.name ?? null, authorRole: a?.role ?? null, summary: `${d.status.toLowerCase()}${note ? `: ${note}` : ""}`, text: viewer?.role === "SENCO" ? d.note ?? "" : undefined, createdAt: d.createdAt, sensitive: thirdParty(a?.role), why: thirdParty(a?.role) ? "Written by someone outside the school staff" : null });
  }
  const mhPupils = new Set<string>();
  for (const pid of new Set(observations.filter((o) => o.sensitivity === "S2_MH").map((o) => o.pupilId))) if (await mhDetailConsent(pid)) mhPupils.add(pid);
  for (const o of observations) {
    if (!noteReadable(o)) continue;
    const sensitive = o.sensitiveReviewNeeded || thirdParty(o.authorRole);
    const readable = viewer ? readableText(viewer, o, { pupilTenantId: o.tenantId, mhDetailConsent: mhPupils.has(o.pupilId) }) : { text: o.body };
    if (!readable) continue;
    items.push({ kind: "observation", id: o.id, pupilId: o.pupilId, pupilName: name.get(o.pupilId) ?? "", authorName: who(o.authorId)?.name ?? null, authorRole: o.authorRole, summary: readable.text, text: viewer?.role === "SENCO" && !("restricted" in readable && readable.restricted) ? o.body : undefined, createdAt: o.createdAt, sensitive, why: o.sensitiveReviewNeeded ? "Marked sensitive by the author" : sensitive ? "Written by someone outside the school staff" : null });
  }
  for (const c of comments) {
    if (!c.pupilId) continue;
    items.push({ kind: "comment", id: c.id, pupilId: c.pupilId, pupilName: name.get(c.pupilId) ?? "", authorName: who(c.authorId)?.name ?? null, authorRole: c.authorRole, summary: c.body, createdAt: c.createdAt, sensitive: true, why: "From the family" });
  }
  for (const v of voices) {
    items.push({ kind: "voice", id: v.id, pupilId: v.pupilId, pupilName: name.get(v.pupilId) ?? "", authorName: who(v.recordedById)?.name ?? null, authorRole: v.recordedByRole, summary: v.body, createdAt: v.createdAt, sensitive: true, why: "The pupil's own words" });
  }
  for (const r of ratings) {
    const o = outcomes.find((x) => x.id === r.outcomeId)!;
    const a = who(r.proposedById);
    items.push({ kind: "rating", id: r.id, pupilId: o.pupilId, pupilName: name.get(o.pupilId) ?? "", authorName: a?.name ?? null, authorRole: a?.role ?? null, summary: `${o.itemRef}: ${ratingLabel(r.rating)} (evidence: ${r.evidenceRef})`, createdAt: r.createdAt, sensitive: thirdParty(a?.role), why: thirdParty(a?.role) ? "Written by someone outside the school staff" : null });
  }
  return items.sort((a, b) => Number(b.sensitive) - Number(a.sensitive) || a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * Approve, return or reject an observation, family comment, pupil voice entry or outcome rating.
 * Sensitive items need `checked: true`, meaning the approver has read it for third-party and safeguarding content.
 */
export async function decide(actor: SessionUser, kind: Exclude<QueueKind, "delivery">, id: string, decision: "APPROVE" | "RETURN" | "REJECT", checked: boolean) {
  const { viewerFor } = await import("./sensitivity-server");
  const queue = await approvalQueue(actor.organisationId ?? "__none__", await viewerFor(actor));
  const item = queue.find((i) => i.kind === kind && i.id === id);
  if (!item) throw new AuthzError("NOT_FOUND", 404);
  if (item.sensitive && decision === "APPROVE" && !checked) throw new AuthzError("SENSITIVE_CHECK_REQUIRED", 400);
  const status = decision === "APPROVE" ? "APPROVED" : decision === "RETURN" ? "RETURNED" : "REJECTED";
  if (kind === "observation") {
    await prisma.observation.update({ where: { id }, data: { approvalStatus: status, ...(item.sensitive && decision === "APPROVE" ? { sensitiveReviewPassed: true } : {}) } });
  } else if (kind === "comment") {
    await prisma.comment.update({ where: { id }, data: { approvalStatus: status } });
  } else if (kind === "voice") {
    await prisma.pupilVoice.update({ where: { id }, data: { approvalStatus: status, approvedById: decision === "APPROVE" ? actor.id : null } });
  } else {
    await prisma.outcomeRating.update({ where: { id }, data: { status, approvedById: decision === "APPROVE" ? actor.id : null } });
  }
  await writeAudit({ tenantId: actor.organisationId, actorId: actor.id, actorRole: actor.role, action: `${kind.toUpperCase()}_${status}`, entityType: kind, entityId: id, after: { sensitiveChecked: checked } });
  return { status };
}
