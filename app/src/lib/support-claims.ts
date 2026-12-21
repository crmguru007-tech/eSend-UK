import { endOfDay, startOfDay } from "date-fns";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError, blockedPupilIds, requirePupilAccess } from "./authz";
import { coveredUserIds, startCover } from "./staff";
import { notify } from "./notify";

/**
 * 360 feedback (video 1): a teaching assistant is not always tied to one pupil. When they sign in they pick
 * the pupils they are supporting in a session (several at once if needed), including the pupils of a colleague
 * who is absent. The pupil's timetable then shows who supported them in each session.
 */
export const SUPPORT_ROLES = ["TA", "TEACHER", "SENCO"];

/** Pupils this person may support: those they are assigned to, plus those of anyone they are covering for. */
async function supportablePupilIds(user: SessionUser) {
  const blocked = new Set(await blockedPupilIds(user.id));
  const own = await prisma.pupilAssignment.findMany({ where: { userId: user.id, active: true }, select: { pupilId: true } });
  return [...new Set(own.map((a) => a.pupilId))].filter((id) => !blocked.has(id));
}

/** Today's sessions this person could pick, with who else has picked them, and their own picks. */
export async function supportOptions(user: SessionUser, now = new Date()) {
  if (!SUPPORT_ROLES.includes(user.role) || !user.organisationId) throw new AuthzError("FORBIDDEN", 403);
  const pupilIds = await supportablePupilIds(user);
  const sessions = pupilIds.length
    ? await prisma.expectedSession.findMany({
        where: { pupilId: { in: pupilIds }, tenantId: user.organisationId, startsAt: { gte: startOfDay(now), lte: endOfDay(now) } },
        include: { provisionItem: true, pupil: true },
        orderBy: { startsAt: "asc" },
      })
    : [];
  const claims = sessions.length ? await prisma.supportClaim.findMany({ where: { expectedSessionId: { in: sessions.map((s) => s.id) } } }) : [];
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set([...claims.map((c) => c.userId), ...sessions.map((s) => s.provisionItem.assigneeUserId).filter(Boolean) as string[]])] } }, select: { id: true, name: true } });
  const name = new Map(people.map((p) => [p.id, p.name]));
  const colleagues = await prisma.user.findMany({
    where: { organisationId: user.organisationId, role: { in: ["TA", "TEACHER"] }, accessRevokedAt: null, id: { not: user.id } },
    select: { id: true, name: true, role: true },
    orderBy: { name: "asc" },
  });
  return {
    sessions: sessions.map((s) => ({
      id: s.id,
      pupilId: s.pupilId,
      pupilName: s.pupil.preferredName || s.pupil.legalName,
      provisionRef: s.provisionItem.itemRef,
      startsAt: s.startsAt,
      plannedWith: s.provisionItem.assigneeUserId ? name.get(s.provisionItem.assigneeUserId) ?? null : null,
      mine: claims.some((c) => c.expectedSessionId === s.id && c.userId === user.id),
      supportedBy: claims.filter((c) => c.expectedSessionId === s.id).map((c) => name.get(c.userId) ?? "a colleague"),
    })),
    colleagues,
    covering: await coveredUserIds(user.id, now),
  };
}

/** Pick one or more of today's sessions to support. */
export async function claimSessions(user: SessionUser, sessionIds: unknown, now = new Date()) {
  if (!SUPPORT_ROLES.includes(user.role) || !user.organisationId) throw new AuthzError("FORBIDDEN", 403);
  const ids = Array.isArray(sessionIds) ? [...new Set(sessionIds.filter((x): x is string => typeof x === "string"))].slice(0, 40) : [];
  if (!ids.length) throw new AuthzError("NOTHING_SELECTED", 400);
  const covering = await coveredUserIds(user.id, now);
  const made = [];
  for (const id of ids) {
    const s = await prisma.expectedSession.findUnique({ where: { id }, include: { provisionItem: true } });
    if (!s || s.tenantId !== user.organisationId) throw new AuthzError("SESSION_NOT_FOUND", 404);
    if (s.startsAt < startOfDay(now) || s.startsAt > endOfDay(now)) throw new AuthzError("TODAY_ONLY", 400);
    await requirePupilAccess(user, s.pupilId, "record");
    const coveringFor = s.provisionItem.assigneeUserId && covering.includes(s.provisionItem.assigneeUserId) ? s.provisionItem.assigneeUserId : null;
    const existing = await prisma.supportClaim.findUnique({ where: { expectedSessionId_userId: { expectedSessionId: s.id, userId: user.id } } });
    made.push(existing ?? (await prisma.supportClaim.create({ data: { tenantId: s.tenantId, userId: user.id, pupilId: s.pupilId, expectedSessionId: s.id, coveringForUserId: coveringFor } })));
  }
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "SUPPORT_SESSIONS_PICKED", entityType: "SupportClaim", after: { sessions: made.length } });
  return made;
}

export async function unclaimSession(user: SessionUser, sessionId: string) {
  const c = await prisma.supportClaim.findUnique({ where: { expectedSessionId_userId: { expectedSessionId: sessionId, userId: user.id } } });
  if (!c) throw new AuthzError("NOT_FOUND", 404);
  await prisma.supportClaim.delete({ where: { id: c.id } });
  return { removed: true };
}

/**
 * A TA says they are covering today for an absent colleague. Cover lasts to the end of today only, gives them
 * the colleague's pupils for the day, and the SENCo is told straight away so it can be checked or ended.
 */
export async function coverTodayFor(user: SessionUser, absentUserId: string, now = new Date()) {
  if (!["TA", "TEACHER"].includes(user.role) || !user.organisationId) throw new AuthzError("FORBIDDEN", 403);
  const absent = await prisma.user.findUnique({ where: { id: String(absentUserId || "") } });
  if (!absent || absent.organisationId !== user.organisationId || !["TA", "TEACHER"].includes(absent.role) || absent.id === user.id) throw new AuthzError("NOT_FOUND", 404);
  if ((await coveredUserIds(user.id, now)).includes(absent.id)) return { already: true };
  const r = await startCover(user, absent.id, user.id, now, now);
  const sencos = await prisma.user.findMany({ where: { organisationId: user.organisationId, role: "SENCO", accessRevokedAt: null }, select: { id: true } });
  await notify(sencos.map((s) => s.id), "approval", `${user.name} is covering today for ${absent.name}`, "/app/staff");
  return { cover: r.cover.id, pupils: r.pupils };
}

/**
 * Who supported each session on a pupil's timetable: the person who recorded it, else whoever picked it, else
 * who it was planned with. For the pupil page's "This week" list.
 */
export async function timetableWithSupport(pupilId: string, from: Date, to: Date) {
  const sessions = await prisma.expectedSession.findMany({
    where: { pupilId, startsAt: { gte: from, lte: to } },
    include: { provisionItem: { select: { itemRef: true, assigneeUserId: true } }, deliveryRecord: { select: { authorId: true, status: true, reason: true, approvalStatus: true } } },
    orderBy: { startsAt: "asc" },
  });
  const claims = sessions.length ? await prisma.supportClaim.findMany({ where: { expectedSessionId: { in: sessions.map((s) => s.id) } } }) : [];
  const ids = new Set<string>();
  for (const s of sessions) {
    if (s.deliveryRecord?.authorId) ids.add(s.deliveryRecord.authorId);
    if (s.provisionItem.assigneeUserId) ids.add(s.provisionItem.assigneeUserId);
  }
  for (const c of claims) ids.add(c.userId);
  const people = ids.size ? await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } }) : [];
  const name = new Map(people.map((p) => [p.id, p.name]));
  return sessions.map((s) => {
    const picked = claims.filter((c) => c.expectedSessionId === s.id).map((c) => name.get(c.userId)).filter(Boolean) as string[];
    const recordedBy = s.deliveryRecord?.authorId ? name.get(s.deliveryRecord.authorId) : undefined;
    const supportedBy = [...new Set([...(recordedBy ? [recordedBy] : []), ...picked])];
    return {
      id: s.id,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      provisionRef: s.provisionItem.itemRef,
      status: s.status,
      reason: s.deliveryRecord?.reason ?? null,
      approvalStatus: s.deliveryRecord?.approvalStatus ?? null,
      supportedBy,
      plannedWith: s.provisionItem.assigneeUserId ? name.get(s.provisionItem.assigneeUserId) ?? null : null,
    };
  });
}
