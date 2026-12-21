import { subDays } from "date-fns";
import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { isParentPool, canApprove } from "./rbac";
import { approvalQueue } from "./approvals";
import { queueEmail } from "./mail";
import { notify } from "./notify";
import { reviewTracker } from "./review-cycle";
import { viewerFor } from "./sensitivity-server";

/**
 * S1: one weekly email per professional listing what is outstanding across all their pupils, as counts.
 * It holds a first name and numbers only (SEC-10), with a link to sign in. Urgent things (safeguarding,
 * decisions, statutory dates passing) are alerted straight away instead; see notify.ts.
 * Sent on DIGEST_WEEKDAY (0 = Sunday ... 6 = Saturday, default 1 = Monday) by the nightly job, at most once
 * in six days per person. A person can switch it off with the `digest: false` preference.
 */
export type DigestCounts = {
  safeguarding: number;
  approvals: number;
  unrecorded: number;
  actionsOverdue: number;
  actionsOpen: number;
  contributions: number;
  reviewsDue: number;
  reportsDue: number;
  decisionsDue: number;
  concerns: number;
};

const SCHOOL_LEADS: Role[] = ["SENCO", "HEADTEACHER"];
const LA: Role[] = ["LA_USER", "LA_ADMIN"];

export async function digestCounts(user: { id: string; role: Role; organisationId: string | null }, now = new Date()): Promise<DigestCounts> {
  const c: DigestCounts = { safeguarding: 0, approvals: 0, unrecorded: 0, actionsOverdue: 0, actionsOpen: 0, contributions: 0, reviewsDue: 0, reportsDue: 0, decisionsDue: 0, concerns: 0 };
  const viewer = await viewerFor(user);
  const org = user.organisationId;

  if (org && viewer.isDsl) {
    c.safeguarding = await prisma.concern.count({ where: { tenantId: org, type: "SAFEGUARDING_ROUTE", status: { not: "RESOLVED" } } });
  }
  if (org && canApprove(user.role)) c.approvals = (await approvalQueue(org, viewer)).length;

  const mine = await prisma.provisionItem.findMany({ where: { assigneeUserId: user.id }, select: { id: true } });
  if (mine.length) {
    c.unrecorded = await prisma.expectedSession.count({
      where: { provisionItemId: { in: mine.map((m) => m.id) }, status: "NO_RECORD", exceptionLabel: null, endsAt: { gte: subDays(now, 7), lt: now } },
    });
  }

  const actions = await prisma.actionItem.findMany({ where: { ownerUserId: user.id, status: "OPEN" }, select: { dueDate: true } });
  c.actionsOverdue = actions.filter((a) => a.dueDate < now).length;
  c.actionsOpen = actions.length - c.actionsOverdue;

  c.contributions = await prisma.reviewContribution.count({ where: { contributorUserId: user.id, status: { in: ["OUTSTANDING", "OVERDUE"] } } });

  if (org && SCHOOL_LEADS.includes(user.role)) {
    const rows = await reviewTracker([org], now);
    c.reviewsDue = rows.filter((r) => r.flags.some((f) => f.includes("no meeting set"))).length;
    c.reportsDue = rows.filter((r) => r.stage === "HELD").length;
    c.concerns = await prisma.concern.count({ where: { tenantId: org, type: { not: "SAFEGUARDING_ROUTE" }, status: { in: ["RAISED", "ACKNOWLEDGED"] } } });
  }
  if (org && LA.includes(user.role)) {
    const schools = await prisma.organisation.findMany({ where: { laId: org }, select: { id: true } });
    c.decisionsDue = (await reviewTracker(schools.map((s) => s.id), now)).filter((r) => r.stage === "REPORTED").length;
  }
  return c;
}

export const DIGEST_COOL_OFF_DAYS = 6;

export function digestWeekday(env: NodeJS.ProcessEnv = process.env) {
  const n = Number(env.DIGEST_WEEKDAY ?? 1);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : 1;
}

/** Queue this week's digests. Returns how many were queued. `force` ignores the weekday (for tests and manual runs). */
export async function queueWeeklyDigests(now = new Date(), opts: { force?: boolean } = {}) {
  if (!opts.force && now.getDay() !== digestWeekday()) return 0;
  const users = await prisma.user.findMany({ where: { accessRevokedAt: null, passwordSetRequired: false } });
  const prefs = await prisma.notificationPreference.findMany({ where: { userId: { in: users.map((u) => u.id) } } });
  const off = new Set(prefs.filter((p) => (p.json as Record<string, unknown> | null)?.digest === false).map((p) => p.userId));
  let queued = 0;
  for (const u of users) {
    if (isParentPool(u.role) || u.role === "SYSTEM_ADMIN" || off.has(u.id)) continue;
    const recent = await prisma.emailOutbox.findFirst({ where: { toUserId: u.id, template: "weeklyDigest", createdAt: { gte: subDays(now, DIGEST_COOL_OFF_DAYS) } } });
    if (recent) continue;
    const counts = await digestCounts(u, now);
    if (!Object.values(counts).some((n) => n > 0)) continue;
    const firstName = u.name.trim().split(/\s+/)[0] ?? "";
    if (await queueEmail({ toEmail: u.email, toUserId: u.id, template: "weeklyDigest", link: "/app/alerts", values: { firstName, ...counts } })) queued++;
  }
  return queued;
}

/**
 * S1 urgent alerts: a statutory review date has passed (review, report or LA decision). Sent straight away
 * to the school's review leads, and to the LA for decisions, at most once a week per review and person.
 */
export async function notifyStatutoryOverdue(now = new Date()) {
  const schools = await prisma.organisation.findMany({ where: { type: "SCHOOL" }, select: { id: true, laId: true } });
  let sent = 0;
  for (const school of schools) {
    const rows = (await reviewTracker([school.id], now)).filter((r) => r.flags.some((f) => f.includes("passed") || f.startsWith("Past")));
    if (!rows.length) continue;
    const leads = await prisma.user.findMany({ where: { organisationId: school.id, role: { in: SCHOOL_LEADS }, accessRevokedAt: null }, select: { id: true } });
    const la = school.laId ? await prisma.user.findMany({ where: { organisationId: school.laId, role: { in: LA }, accessRevokedAt: null }, select: { id: true } }) : [];
    for (const r of rows) {
      const link = `/app/pupils/${r.pupilId}`;
      const people = [...leads, ...(r.stage === "REPORTED" ? la : [])].map((u) => u.id);
      const fresh: string[] = [];
      for (const id of people) {
        const already = await prisma.notification.findFirst({ where: { userId: id, kind: "statutory", link, createdAt: { gte: subDays(now, 7) } } });
        if (!already) fresh.push(id);
      }
      sent += await notify(fresh, "statutory", "A review date has passed", link);
    }
  }
  return sent;
}
