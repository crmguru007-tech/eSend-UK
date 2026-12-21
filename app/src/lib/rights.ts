import { addDays } from "date-fns";
import { prisma } from "./db";
import { REQUEST_CONSENT_PURPOSES } from "./request-rules";
import { unusablePasswordHash, createPasswordSetToken } from "./invites";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";

/**
 * A9: rights pass from parents to the young person at the end of compulsory school age (in England, the last
 * Friday in June of the school year in which they turn 16), unless the young person lacks capacity, when a
 * representative acts for them. PLACEHOLDER handling until the rules are confirmed (Q7):
 *   - nothing changes automatically; the SENCo is alerted 60 days before and records the decision;
 *   - YOUNG_PERSON: the young person gets their own account with full access, and parents become view-only;
 *   - REPRESENTATIVE: a named parent keeps full access as representative; the capacity decision, who made it
 *     and when, are recorded. Other parents become view-only.
 */
export const RIGHTS_ALERT_DAYS = 60;

export function compulsorySchoolAgeEnd(dateOfBirth: Date) {
  const sixteenth = new Date(Date.UTC(dateOfBirth.getUTCFullYear() + 16, dateOfBirth.getUTCMonth(), dateOfBirth.getUTCDate()));
  // School year runs 1 September to 31 August.
  const endYear = sixteenth.getUTCMonth() >= 8 ? sixteenth.getUTCFullYear() + 1 : sixteenth.getUTCFullYear();
  const d = new Date(Date.UTC(endYear, 5, 30));
  while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

export class RightsError extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function decideRights(
  actor: SessionUser,
  pupilId: string,
  d: { holder: "YOUNG_PERSON" | "REPRESENTATIVE"; youngPersonEmail?: string; representativeUserId?: string; capacityAssessedBy?: string; capacityAssessedOn?: string; note?: string },
  now = new Date()
) {
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } });
  const due = compulsorySchoolAgeEnd(pupil.dateOfBirth);
  if (addDays(due, -RIGHTS_ALERT_DAYS) > now) throw new RightsError("NOT_YET_DUE", 409);
  const links = await prisma.parentPupilLink.findMany({ where: { pupilId } });
  let invite: { email: string; url: string } | null = null;
  let holderUserId: string;
  if (d.holder === "YOUNG_PERSON") {
    const email = String(d.youngPersonEmail || "").trim().toLowerCase();
    if (!EMAIL.test(email)) throw new RightsError("EMAIL_REQUIRED");
    let user = await prisma.user.findUnique({ where: { email } });
    if (user && user.role !== "PUPIL") throw new RightsError("EMAIL_IN_USE", 409);
    if (!user) {
      user = await prisma.user.create({
        data: {
          email,
          name: pupil.preferredName || pupil.legalName,
          role: "PUPIL",
          organisationId: pupil.tenantId,
          passwordHash: await unusablePasswordHash(),
          passwordSetRequired: true,
          mfaEnabled: false,
          identityPool: "parent_external",
        },
      });
      const t = await createPasswordSetToken({ userId: user.id, createdById: actor.id });
      invite = { email, url: t.url };
    }
    holderUserId = user.id;
    const own = links.find((l) => l.parentUserId === user!.id);
    if (own) await prisma.parentPupilLink.update({ where: { id: own.id }, data: { rightsHolder: true, access: "FULL" } });
    else await prisma.parentPupilLink.create({ data: { pupilId, parentUserId: user.id, hasParentalResponsibility: false, label: "Young person", rightsHolder: true, access: "FULL" } });
  } else {
    const rep = links.find((l) => l.parentUserId === d.representativeUserId);
    if (!rep) throw new RightsError("REPRESENTATIVE_NOT_LINKED");
    if (!d.capacityAssessedBy?.trim() || !d.capacityAssessedOn) throw new RightsError("CAPACITY_DECISION_REQUIRED");
    holderUserId = rep.parentUserId;
    await prisma.parentPupilLink.update({ where: { id: rep.id }, data: { rightsHolder: true, access: "FULL", label: "Representative" } });
  }
  for (const l of links) if (l.parentUserId !== holderUserId) await prisma.parentPupilLink.update({ where: { id: l.id }, data: { rightsHolder: false, access: "VIEW_ONLY" } });
  const decision = {
    holder: d.holder,
    holderUserId,
    compulsorySchoolAgeEnds: due.toISOString().slice(0, 10),
    capacityAssessedBy: d.capacityAssessedBy?.trim() || null,
    capacityAssessedOn: d.capacityAssessedOn || null,
    note: d.note?.trim() || null,
    decidedById: actor.id,
  };
  await prisma.pupil.update({ where: { id: pupilId }, data: { rightsHolder: d.holder, rightsDecidedAt: now, rightsDecisionJson: decision } });
  await writeAudit({ tenantId: pupil.tenantId, actorId: actor.id, actorRole: actor.role, action: "RIGHTS_TRANSFERRED", entityType: "Pupil", entityId: pupilId, after: decision });
  await notify([...links.map((l) => l.parentUserId), holderUserId], "planVersion", "Who can act on a record has changed", `/app/pupils/${pupilId}`);
  // T19: consent given by a parent before the switch no longer counts for a request; the new rights-holder
  // is asked to give their own (earlier records stay).
  const asked = await prisma.consentRecord.findMany({ where: { pupilId } });
  if (asked.some((c) => c.purpose in REQUEST_CONSENT_PURPOSES)) await notify([holderUserId], "request", "Please give your own consent decisions: they are now yours to make", `/app/pupils/${pupilId}`);
  return { decision, invite };
}

/** Nightly: tell the SENCo about pupils whose rights transfer is coming up and has not been decided. */
export async function notifyRightsDue(now = new Date()) {
  const pupils = await prisma.pupil.findMany({ where: { status: "ACTIVE", rightsHolder: null } });
  let n = 0;
  for (const p of pupils) {
    if (!p.dateOfBirth) continue;
    const due = compulsorySchoolAgeEnd(p.dateOfBirth);
    if (addDays(due, -RIGHTS_ALERT_DAYS) > now) continue;
    const sencos = await prisma.user.findMany({ where: { organisationId: p.tenantId, role: "SENCO", accessRevokedAt: null }, select: { id: true } });
    n += await notify(sencos.map((s) => s.id), "review", "A pupil is reaching the end of compulsory school age", `/app/pupils/${p.id}`);
  }
  return n;
}
