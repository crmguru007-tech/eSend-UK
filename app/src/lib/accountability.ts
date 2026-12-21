import { inheritedExceptions } from "./calendar";
import { ENGLAND_WALES_BANK_HOLIDAYS } from "./bank-holidays";
import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { notify } from "./notify";
import { writeAudit } from "./audit";

/**
 * Epic N: provision accountability. School days come from the school's calendar (C4): weekends, INSET
 * days, bank holidays and closures do not count.
 */
const NON_SCHOOL = ["INSET", "BANK_HOLIDAY", "SCHOOL_CLOSURE", "TERM_HOLIDAY"];
const LEADS: Role[] = ["SENCO", "HEADTEACHER"];
export const UNASSIGNED_SCHOOL_DAYS = 10;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** The date `n` school days after `from` (pure, given the closure days). */
export function addSchoolDays(from: Date, n: number, closed: Set<string>) {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !closed.has(ymd(d))) left--;
  }
  return d;
}

export async function closedDays(tenantId: string) {
  const rows = [...(await prisma.calendarException.findMany({ where: { tenantId } })), ...(await inheritedExceptions(tenantId))];
  // S4: England and Wales bank holidays are never school days, whether or not anyone entered them.
  return new Set([...rows.filter((r) => NON_SCHOOL.includes(r.type)).map((r) => ymd(r.date)), ...ENGLAND_WALES_BANK_HOLIDAYS]);
}

/** Area of a plan item: F is education (the school acts); G is health, H social care (their oversight roles, U5 and U6). */
export function areaOf(section: string | null | undefined) {
  const s = (section ?? "F").trim().toUpperCase().charAt(0);
  return s === "G" ? "HEALTH" : s === "H" ? "SOCIAL_CARE" : "EDUCATION";
}

/** N3: provision still unassigned 10 school days after the plan was activated. One alert per item. */
export async function flagUnassignedProvision(now = new Date()) {
  const plans = await prisma.ehcpVersion.findMany({ where: { status: "CURRENT" } });
  let flagged = 0;
  const closedBy = new Map<string, Set<string>>();
  for (const plan of plans) {
    const activated = plan.issueDate ?? plan.createdAt;
    if (!activated) continue;
    if (!closedBy.has(plan.tenantId)) closedBy.set(plan.tenantId, await closedDays(plan.tenantId));
    if (addSchoolDays(activated, UNASSIGNED_SCHOOL_DAYS, closedBy.get(plan.tenantId)!) > now) continue;
    const items = await prisma.provisionItem.findMany({ where: { planVersionId: plan.id, assigneeUserId: null, unassignedAlertAt: null } });
    const open = items.filter((i) => !i.isSchoolOnly);
    if (!open.length) continue;
    const leads = await prisma.user.findMany({ where: { organisationId: plan.tenantId, role: { in: LEADS }, accessRevokedAt: null } });
    const edu = open.filter((i) => areaOf(i.section) === "EDUCATION").length;
    const other = open.length - edu;
    await notify(
      leads.map((l) => l.id),
      "statutory",
      `${open.length} plan provision item${open.length === 1 ? " is" : "s are"} still not assigned 10 school days after the plan was activated${other ? ` (${other} health or social care, to pass to the right service)` : ""}`,
      `/app/pupils/${plan.pupilId}`
    );
    await prisma.provisionItem.updateMany({ where: { id: { in: open.map((i) => i.id) } }, data: { unassignedAlertAt: now } });
    flagged += open.length;
  }
  return flagged;
}

/** N7: a member of staff leaves or loses access; every item they deliver is flagged for the SENCo. */
export async function flagStaffLeaving(userId: string, reason: string) {
  const items = await prisma.provisionItem.findMany({ where: { assigneeUserId: userId } });
  if (!items.length) return 0;
  const now = new Date();
  await prisma.provisionItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { staffingFlagAt: now, staffingFlagReason: reason } });
  const tenants = [...new Set(items.map((i) => i.tenantId))];
  for (const t of tenants) {
    const senco = await prisma.user.findMany({ where: { organisationId: t, role: { in: LEADS }, accessRevokedAt: null } });
    const n = items.filter((i) => i.tenantId === t).length;
    await notify(senco.map((s) => s.id).filter((id) => id !== userId), "statutory", `${n} provision item${n === 1 ? " needs" : "s need"} a new member of staff`, "/app");
    await writeAudit({ tenantId: t, actorId: null, actorRole: null, action: "PROVISION_STAFFING_FLAGGED", entityType: "User", entityId: userId, after: { items: n, reason } });
  }
  return items.length;
}

/** Items a SENCo needs to act on: unassigned or staffing flagged (for the dashboard). */
export async function provisionNeedingStaff(tenantId: string) {
  const plans = await prisma.ehcpVersion.findMany({ where: { tenantId, status: "CURRENT" } });
  if (!plans.length) return [];
  const items = await prisma.provisionItem.findMany({ where: { planVersionId: { in: plans.map((p) => p.id) } } });
  const pupils = await prisma.pupil.findMany({ where: { id: { in: [...new Set(items.map((i) => i.pupilId))] } } });
  return items
    .filter((i) => !i.isSchoolOnly && (!i.assigneeUserId || i.staffingFlagAt))
    .map((i) => {
      const p = pupils.find((x) => x.id === i.pupilId);
      return { id: i.id, pupilId: i.pupilId, pupil: p ? p.preferredName || p.legalName.split(" ")[0] : "", itemRef: i.itemRef, area: areaOf(i.section), why: i.staffingFlagAt ? i.staffingFlagReason ?? "Staff change" : "Not assigned" };
    });
}

/** N7: staff whose access end date has passed: flag what they delivered (once). */
export async function flagExpiredStaff(now = new Date()) {
  const gone = await prisma.user.findMany({ where: { accessExpiresAt: { lte: now } } });
  let n = 0;
  for (const u of gone) {
    const open = await prisma.provisionItem.findMany({ where: { assigneeUserId: u.id, staffingFlagAt: null } });
    if (open.length) n += await flagStaffLeaving(u.id, "Their access end date has passed");
  }
  return n;
}
