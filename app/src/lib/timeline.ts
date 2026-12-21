import { CONFIDENTIAL_FOOTER } from "./review-export";
import { heldFrom } from "./safeguarding-extra";
import { limitedView } from "./authz";
import type { Role } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { isParentPool } from "./rbac";
import { reasonLabel } from "./delivery-reasons";
import { ratingLabel } from "./ratings";
import { canSeeConcern } from "./concerns";
import { mhDetailConsent, readableText, viewerFor } from "./sensitivity-server";
import type { Viewer } from "./sensitivity";
import { canReadStaffNote } from "./staff-notes";

export const TIMELINE_TYPES = ["delivery", "observation", "rating", "comment", "report", "concern"] as const;
export type TimelineType = (typeof TIMELINE_TYPES)[number];

export type TimelineItem = {
  id: string;
  type: TimelineType;
  at: Date;
  authorId: string | null;
  authorName: string | null;
  /** U11: the person a delegate recorded this for. */
  onBehalfOfId?: string;
  authorRole: Role | null;
  provisionItemId: string | null;
  provisionRef: string | null;
  outcomeId: string | null;
  outcomeRef: string | null;
  status: string | null;
  audience: string | null;
  summary: string;
  lateEntry: boolean;
  /** Pupil's school, used for concern visibility. */
  tenantId?: string;
  /** A care provider's own safeguarding concern (360 feedback, video 10). */
  providerOrgId?: string | null;
  /** Q1: sensitivity class, and the summary shown to people who may only see a summary (Q2). */
  sensitivity?: string;
  altSummary?: string | null;
  /** True when the content was replaced by a summary or a "restricted" note for this viewer. */
  restricted?: boolean;
};

export type TimelineFilters = {
  from?: Date;
  to?: Date;
  types?: TimelineType[];
  provisionItemId?: string;
  outcomeId?: string;
  authorId?: string;
};

const PUBLISHED = new Set(["APPROVED", "AUTO_PUBLISHED"]);
const SENIOR = new Set<Role>(["SENCO", "HEADTEACHER", "DPO"]);
const LA = new Set<Role>(["LA_USER", "LA_ADMIN"]);

/**
 * Who may see which evidence on a pupil's timeline (caller must already have read access):
 *  - families: published delivery, approved items addressed to parents, approved ratings, their own concerns;
 *  - school admin (A7): delivery status and comments only, never narrative notes, observations or reports;
 *  - LA: delivery status, approved ratings, and items addressed to the LA;
 *  - other staff: everything except SENCo-only items, which only senior staff and the author see.
 */
export function canSeeItem(user: Pick<SessionUser, "id" | "role" | "organisationId"> & { isDsl?: boolean; isCareManager?: boolean }, item: TimelineItem, ctx: { caseOfficer?: boolean } = {}): boolean {
  const own = item.authorId === user.id;
  if (item.type === "concern") {
    return canSeeConcern(user, { raisedById: item.authorId ?? "", type: item.audience ?? "", tenantId: item.tenantId ?? "", providerOrgId: item.providerOrgId }, ctx);
  }
  // 360 feedback (video 5): a message from the family is read by the SENCo and authorised senior staff
  // (headteacher, data protection officer) at the child's school only: not teaching assistants, teachers,
  // the school office, the council or other family members.
  if (item.type === "comment" && item.authorRole && isParentPool(item.authorRole)) {
    return own || (SENIOR.has(user.role) && (!item.tenantId || user.organisationId === item.tenantId));
  }
  if (isParentPool(user.role)) {
    switch (item.type) {
      case "delivery":
        return PUBLISHED.has(item.status || "");
      case "rating":
        return item.status === "APPROVED";
      case "observation":
      case "comment":
      case "report":
        return own || (item.audience === "PARENT" && PUBLISHED.has(item.status || ""));
    }
  }
  if (LA.has(user.role)) {
    if (item.type === "delivery") return true;
    if (item.type === "rating") return item.status === "APPROVED";
    return item.audience === "LA" && (item.status === null || PUBLISHED.has(item.status));
  }
  if (user.role === "SCHOOL_ADMIN") {
    return item.type === "delivery" || item.type === "comment";
  }
  if (item.audience === "SENCO_ONLY") return own || SENIOR.has(user.role);
  return true;
}

/** Narrative fields a role must not read even when the item itself is visible. */
function redact(user: Pick<SessionUser, "role">, item: TimelineItem): TimelineItem {
  if (item.type === "delivery" && (user.role === "SCHOOL_ADMIN" || LA.has(user.role))) {
    return { ...item, summary: item.summary.split(" — ")[0] };
  }
  return item;
}

export async function buildTimeline(
  user: Pick<SessionUser, "id" | "role" | "organisationId">,
  pupilId: string,
  f: TimelineFilters = {}
): Promise<TimelineItem[]> {
  const want = (t: TimelineType) => !f.types?.length || f.types.includes(t);
  const [deliveries, observations, outcomes, comments, reports, concerns, provisions] = await Promise.all([
    want("delivery") ? prisma.deliveryRecord.findMany({ where: { pupilId } }) : [],
    want("observation") ? prisma.observation.findMany({ where: { pupilId } }) : [],
    prisma.outcome.findMany({ where: { pupilId } }),
    want("comment") ? prisma.comment.findMany({ where: { pupilId } }) : [],
    want("report") ? prisma.report.findMany({ where: { pupilId } }) : [],
    want("concern") ? prisma.concern.findMany({ where: { pupilId } }) : [],
    prisma.provisionItem.findMany({ where: { pupilId } }),
  ]);
  const ratings = want("rating") && outcomes.length
    ? await prisma.outcomeRating.findMany({ where: { outcomeId: { in: outcomes.map((o) => o.id) } } })
    : [];
  const provRef = new Map(provisions.map((p) => [p.id, p.itemRef]));
  const outRef = new Map(outcomes.map((o) => [o.id, o.itemRef]));

  const items: TimelineItem[] = [];
  const base = { provisionItemId: null, provisionRef: null, outcomeId: null, outcomeRef: null, lateEntry: false, authorName: null };
  for (const d of deliveries) {
    items.push({
      ...base,
      id: d.id,
      type: "delivery",
      at: d.occurredAt,
      authorId: d.authorId,
      authorRole: d.authorRole,
      provisionItemId: d.provisionItemId,
      provisionRef: provRef.get(d.provisionItemId) ?? null,
      status: d.approvalStatus,
      audience: d.audience,
      summary: [d.status + (d.reason ? ` (${reasonLabel(d.reason)})` : ""), d.note].filter(Boolean).join(" — "),
      lateEntry: d.lateEntry,
      sensitivity: d.note ? d.sensitivity : undefined,
      onBehalfOfId: d.onBehalfOfUserId ?? undefined,
    });
  }
  for (const o of observations) {
    items.push({ ...base, id: o.id, type: "observation", at: o.createdAt, authorId: o.authorId, authorRole: o.authorRole, status: o.approvalStatus, audience: o.audience, summary: o.body, sensitivity: o.sensitivity, altSummary: o.summary });
  }
  for (const r of ratings) {
    items.push({
      ...base,
      id: r.id,
      type: "rating",
      at: r.createdAt,
      authorId: r.proposedById,
      authorRole: null,
      outcomeId: r.outcomeId,
      outcomeRef: outRef.get(r.outcomeId) ?? null,
      status: r.status,
      audience: null,
      summary: `Rating: ${ratingLabel(r.rating)} (evidence: ${r.evidenceRef})`,
    });
  }
  for (const c of comments) {
    items.push({ ...base, id: c.id, type: "comment", at: c.createdAt, authorId: c.authorId, authorRole: c.authorRole, status: c.withdrawnAt ? "WITHDRAWN" : c.approvalStatus, audience: c.audience, summary: c.body, sensitivity: c.sensitivity, tenantId: c.tenantId });
  }
  for (const r of reports) {
    items.push({ ...base, id: r.id, type: "report", at: r.periodEnd, authorId: r.authorId, authorRole: r.authorRole, status: null, audience: r.audience, summary: `${r.frequency} report: ${r.body.slice(0, 300)}`, lateEntry: r.lateEntry, sensitivity: r.sensitivity });
  }
  for (const c of concerns) {
    // For concerns, `audience` carries the concern type (used for visibility).
    items.push({ ...base, id: c.id, type: "concern", at: c.createdAt, authorId: c.raisedById, authorRole: null, status: c.status, audience: c.type, summary: `${c.type}: ${c.body}`, tenantId: c.tenantId, providerOrgId: c.providerOrgId, sensitivity: c.sensitivity });
  }

  // Q1: sensitivity classes apply on top of the audience rules.
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  const viewer: Viewer = await viewerFor(user);
  const caseOfficer = (user.role === "LA_USER" || user.role === "LA_ADMIN") && Boolean(await prisma.pupilAssignment.findFirst({ where: { pupilId, userId: user.id, active: true } }));
  const mh = items.some((i) => i.sensitivity === "S2_MH") ? await mhDetailConsent(pupilId) : false;
  // R3: records a safeguarding lead has held from this person are simply not there.
  const held = await heldFrom(user.id, pupilId);
  // U9: a commissioned provider sees their own entries, sessions of the provision they deliver
  // (themselves or for a colleague they act for), and approved progress ratings. Nothing else.
  const providerScope = (await limitedView(user, pupilId)) ? await providerProvisionIds(user.id, pupilId) : null;
  const filtered = items
    .filter((i) => !held.has(`${i.type}:${i.id}`))
    .filter((i) => !providerScope || i.authorId === user.id || (i.type === "delivery" && providerScope.has(i.provisionItemId ?? "")) || (i.type === "rating" && i.status === "APPROVED"))
    .filter((i) => (!f.from || i.at >= f.from) && (!f.to || i.at <= f.to))
    .filter((i) => !f.provisionItemId || i.provisionItemId === f.provisionItemId)
    .filter((i) => !f.outcomeId || i.outcomeId === f.outcomeId)
    .filter((i) => !f.authorId || i.authorId === f.authorId)
    .filter((i) => canSeeItem(viewer, i, { caseOfficer }))
    // 360 feedback (video 3): staff notes are read only by their author and the SENCo. Others still see that
    // a session happened (and why it did not), but not the note; private observations are not listed at all.
    .map((i) => {
      if (i.type !== "delivery" && i.type !== "observation") return i;
      if (canReadStaffNote(viewer, { authorId: i.authorId, authorRole: i.authorRole, tenantId: pupil?.tenantId ?? "", sensitivity: i.sensitivity })) return i;
      if (i.type === "observation") return null;
      return { ...i, summary: i.summary.split(" — ")[0], sensitivity: undefined };
    })
    .filter((i): i is TimelineItem => i !== null)
    .map((i) => {
      if (!i.sensitivity || i.type === "concern") return i;
      if (i.type === "delivery") {
        // The session's status stays visible; only the note is restricted.
        const [status, ...rest] = i.summary.split(" — ");
        const d = readableText(viewer, { sensitivity: i.sensitivity, authorId: i.authorId, body: rest.join(" — "), summary: null }, { pupilTenantId: pupil?.tenantId ?? "", mhDetailConsent: mh });
        return d && !d.restricted ? i : { ...i, summary: `${status} — ${d ? d.text : "note restricted"}`, restricted: true };
      }
      const r = readableText(viewer, { sensitivity: i.sensitivity, authorId: i.authorId, body: i.summary, summary: i.altSummary }, { pupilTenantId: pupil?.tenantId ?? "", mhDetailConsent: mh });
      return r ? { ...i, summary: r.text, restricted: r.restricted } : null;
    })
    .filter((i): i is TimelineItem => i !== null)
    .map((i) => redact(user, { ...i, altSummary: undefined }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());

  const authorIds = [...new Set(filtered.flatMap((i) => [i.authorId, i.onBehalfOfId]).filter(Boolean))] as string[];
  const authors = authorIds.length
    ? await prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true, role: true } })
    : [];
  const byId = new Map(authors.map((a) => [a.id, a]));
  return filtered.map((i) => {
    const a = i.authorId ? byId.get(i.authorId) : undefined;
    // U11: both names on an entry made for a colleague.
    const forWhom = i.onBehalfOfId ? byId.get(i.onBehalfOfId)?.name : undefined;
    return { ...i, authorName: a?.name ? (forWhom ? `${a.name} for ${forWhom}` : a.name) : null, authorRole: i.authorRole ?? a?.role ?? null };
  });
}

/** U9: provision on this child's plan that `userId` delivers, or delivers for a colleague (U11 delegation, C8 cover). */
export async function providerProvisionIds(userId: string, pupilId: string, now = new Date()) {
  const delegations = (await prisma.delegation.findMany({ where: { toUserId: userId, endedAt: null } })).filter((d) => d.startsAt <= now && d.endsAt > now).map((d) => d.fromUserId);
  const covers = (await prisma.coverArrangement.findMany({ where: { coverUserId: userId, endedAt: null } })).filter((c) => c.startsAt <= now && c.endsAt >= now).map((c) => c.absentUserId);
  const items = await prisma.provisionItem.findMany({ where: { pupilId, assigneeUserId: { in: [userId, ...delegations, ...covers] } } });
  return new Set(items.map((i) => i.id));
}

/** CSV with spreadsheet formula injection neutralised. */
export function timelineCsv(items: TimelineItem[]): string {
  const cell = (v: unknown) => {
    let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["date", "type", "provision", "outcome", "author", "role", "status", "audience", "late", "summary"];
  const rows = items.map((i) =>
    [i.at, i.type, i.provisionRef, i.outcomeRef, i.authorName, i.authorRole, i.status, i.audience, i.lateEntry ? "yes" : "", i.summary].map(cell).join(",")
  );
  // Q7: every export carries the confidentiality notice.
  return [header.join(","), ...rows, "", cell(CONFIDENTIAL_FOOTER)].join("\r\n") + "\r\n";
}
