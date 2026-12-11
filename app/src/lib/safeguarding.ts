import type { Concern, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { notify } from "./notify";
import { queueEmail } from "./mail";
import { writeAudit } from "./audit";
import { safeguardingLeads } from "./sensitivity-server";

/** R1: OrgSetting key on the LA's organisation: its children's services front door or MASH email. */
export const FRONT_DOOR_SETTING = "safeguardingFrontDoorEmail";

export { EMERGENCY_NOTICE } from "./concerns";

export async function frontDoorEmail(laId: string | null | undefined) {
  if (!laId) return null;
  const row = await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: laId, key: FRONT_DOOR_SETTING } } });
  return row?.value || null;
}

/**
 * R1: send a safeguarding concern to the right people, straight away and whatever their alert settings:
 *  - the school's designated safeguarding leads (the headteacher when none is named, and that gap is recorded);
 *  - the LA case officers working with the pupil;
 *  - the LA's front door or MASH, by an email that names no child (they contact the school's DSL).
 * The concern itself is restricted (S4). Who it went to is kept on the concern and in the audit log.
 */
export async function routeSafeguardingConcern(concern: Concern, opts: { excludeUserIds?: string[] } = {}) {
  const school = await prisma.organisation.findUnique({ where: { id: concern.tenantId } });
  const found = await safeguardingLeads(concern.tenantId);
  // R4: a concern about the headteacher never reaches the headteacher, even when they are a safeguarding lead.
  const leads = { ...found, ids: found.ids.filter((id) => !opts.excludeUserIds?.includes(id)) };
  const assigned = await prisma.pupilAssignment.findMany({ where: { pupilId: concern.pupilId, active: true } });
  const caseOfficers = school?.laId
    ? await prisma.user.findMany({ where: { id: { in: assigned.map((a) => a.userId) }, organisationId: school.laId, role: { in: ["LA_USER", "LA_ADMIN"] }, accessRevokedAt: null } })
    : [];
  const recipients = [...leads.ids, ...caseOfficers.map((u) => u.id)].filter((id) => id !== concern.raisedById);
  await notify(recipients, "safeguarding", "Urgent: a safeguarding concern has been raised", `/app/pupils/${concern.pupilId}`);
  const frontDoor = await frontDoorEmail(school?.laId);
  const emailed = frontDoor ? Boolean(await queueEmail({ toEmail: frontDoor, template: "safeguardingFrontDoor", link: "/login" })) : false;
  const routing = { dsl: leads.ids, noDslNamed: !leads.named, caseOfficers: caseOfficers.map((u) => u.id), frontDoorEmailed: emailed };
  await prisma.concern.update({ where: { id: concern.id }, data: { sensitivity: "S4", routingJson: routing as unknown as Prisma.InputJsonValue } });
  await writeAudit({ tenantId: concern.tenantId, actorId: concern.raisedById, action: "SAFEGUARDING_ROUTED", entityType: "Concern", entityId: concern.id, after: routing });
  return routing;
}
