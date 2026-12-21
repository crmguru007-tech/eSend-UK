import { subDays } from "date-fns";
import { prisma } from "./db";

export const GAP_ESCALATION_DAYS = 14;
/**
 * 360 feedback (videos 4 and 7): an overdue (or hand-escalated) action goes to the SENCo and the SLT lead
 * for SEND straight away, never to the headteacher first. If the SLT lead has not acted on it within this
 * many days, it goes on to the headteacher (unless the headteacher is the SLT lead, who already has it).
 */
export const ACTION_ESCALATION_DAYS = 0;
export const HEAD_ESCALATION_DAYS = 7;

export type EscalationStage = "NONE" | "SLT" | "HEAD";
type ActionLike = { status: string; escalated: boolean; dueDate: Date; escalatedAt?: Date | null; sltActedAt?: Date | null; headEscalatedAt?: Date | null };

/** Where an open action stands: with the SENCo and SLT lead, or gone on to the headteacher. Pure. */
export function actionStage(a: ActionLike, now = new Date()): EscalationStage {
  if (a.status !== "OPEN") return "NONE";
  if (!a.escalated && a.dueDate >= now) return "NONE";
  if (a.headEscalatedAt) return "HEAD";
  const since = a.escalatedAt ?? a.dueDate;
  if (!a.sltActedAt && since < subDays(now, HEAD_ESCALATION_DAYS)) return "HEAD";
  return "SLT";
}

/** Who at the school receives escalations: the SENCos, the SLT leads for SEND, and the headteachers. */
export async function escalationPeople(tenantId: string) {
  const people = await prisma.user.findMany({ where: { organisationId: tenantId, accessRevokedAt: null, OR: [{ role: { in: ["SENCO", "HEADTEACHER"] } }, { sltSendLead: true }] }, select: { id: true, role: true, sltSendLead: true } });
  return {
    senco: people.filter((p) => p.role === "SENCO").map((p) => p.id),
    slt: people.filter((p) => p.sltSendLead).map((p) => p.id),
    heads: people.filter((p) => p.role === "HEADTEACHER").map((p) => p.id),
  };
}

/** What this person sees on the Escalations page: SENCo and SLT lead everything; the headteacher what reached them. */
export type OversightViewer = { role: string; sltSendLead?: boolean; schoolHasSltLead?: boolean };
export function seesStage(v: OversightViewer, stage: EscalationStage) {
  if (stage === "NONE") return false;
  if (v.role === "SENCO" || v.sltSendLead) return true;
  // With no SLT lead named yet, the headteacher stands in, so nothing is lost.
  if (v.role === "HEADTEACHER") return stage === "HEAD" || v.schoolHasSltLead === false;
  return false;
}

/**
 * What senior leaders should step in on at one school (F3): actions that someone escalated or that are a
 * week past due, sessions left unrecorded for two weeks, and concerns escalated or past their response date.
 */
export async function schoolOversight(tenantId: string, now = new Date(), excludePupilIds: string[] = [], viewer?: OversightViewer) {
  const skip = new Set(excludePupilIds);
  const [actions, gaps, concerns, pupils] = await Promise.all([
    prisma.actionItem.findMany({ where: { tenantId, status: "OPEN" } }),
    prisma.expectedSession.findMany({
      where: { tenantId, status: "NO_RECORD", endsAt: { lt: subDays(now, GAP_ESCALATION_DAYS) } },
      select: { pupilId: true, startsAt: true },
    }),
    prisma.concern.findMany({ where: { tenantId, status: { not: "RESOLVED" } } }),
    prisma.pupil.findMany({ where: { tenantId }, select: { id: true, legalName: true, preferredName: true } }),
  ]);
  const name = new Map(pupils.map((p) => [p.id, p.preferredName || p.legalName]));

  const escalatedActions = actions
    .filter((a) => !skip.has(a.pupilId))
    .map((a) => ({ ...a, stage: actionStage(a, now) }))
    .filter((a) => (viewer ? seesStage(viewer, a.stage) : a.stage !== "NONE"))
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
    .map((a) => ({ ...a, pupilName: name.get(a.pupilId) ?? "Unknown", daysOverdue: Math.max(0, Math.floor((now.getTime() - a.dueDate.getTime()) / 86_400_000)) }));

  const gapsByPupil = new Map<string, { count: number; oldest: Date }>();
  for (const g of gaps) {
    if (skip.has(g.pupilId)) continue;
    const e = gapsByPupil.get(g.pupilId);
    if (!e) gapsByPupil.set(g.pupilId, { count: 1, oldest: g.startsAt });
    else {
      e.count++;
      if (g.startsAt < e.oldest) e.oldest = g.startsAt;
    }
  }
  const persistentGaps = [...gapsByPupil.entries()]
    .map(([pupilId, v]) => ({ pupilId, pupilName: name.get(pupilId) ?? "Unknown", ...v }))
    .sort((a, b) => b.count - a.count);

  // Safeguarding referrals stay with the safeguarding process and are not listed here.
  const overdueConcerns = concerns
    .filter((c) => !skip.has(c.pupilId) && c.type !== "SAFEGUARDING_ROUTE")
    .filter((c) => c.escalated || (c.respondDueAt && c.respondDueAt < now))
    .map((c) => ({ id: c.id, pupilId: c.pupilId, pupilName: name.get(c.pupilId) ?? "Unknown", type: c.type, status: c.status, respondDueAt: c.respondDueAt, escalated: c.escalated }));

  return { escalatedActions, persistentGaps, overdueConcerns };
}

/**
 * Nightly (and on demand): newly overdue actions go to the SENCo and the SLT lead for SEND; actions the SLT
 * lead has not acted on within HEAD_ESCALATION_DAYS go on to the headteacher. Each step is recorded once.
 */
export async function runActionEscalations(now = new Date()) {
  const { notify } = await import("./notify");
  const open = await prisma.actionItem.findMany({ where: { status: "OPEN" } });
  let toSlt = 0;
  let toHead = 0;
  const byTenant = new Map<string, Awaited<ReturnType<typeof escalationPeople>>>();
  const peopleFor = async (t: string) => byTenant.get(t) ?? byTenant.set(t, await escalationPeople(t)).get(t)!;
  for (const a of open) {
    const link = `/app/pupils/${a.pupilId}`;
    if (!a.escalatedAt && (a.escalated || a.dueDate < now)) {
      await prisma.actionItem.update({ where: { id: a.id }, data: { escalatedAt: now } });
      const p = await peopleFor(a.tenantId);
      await notify([...p.senco, ...(p.slt.length ? p.slt : p.heads)], "overdue", "An action is overdue and has been escalated to you", link);
      toSlt++;
      continue;
    }
    if (!a.headEscalatedAt && actionStage(a, now) === "HEAD") {
      await prisma.actionItem.update({ where: { id: a.id }, data: { headEscalatedAt: now } });
      const p = await peopleFor(a.tenantId);
      const heads = p.heads.filter((h) => !p.slt.includes(h));
      if (heads.length) await notify(heads, "overdue", "An escalated action has not been acted on and now needs you", link);
      toHead++;
    }
  }
  return { toSlt, toHead };
}
