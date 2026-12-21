import type { Concern, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import { careManagers, safeguardingLeads } from "./sensitivity-server";

/** R1: OrgSetting key on the LA's organisation: its children's services front door or MASH email. */
export const FRONT_DOOR_SETTING = "safeguardingFrontDoorEmail";

export { EMERGENCY_NOTICE } from "./concerns";

/** The council's front door address, shown to the DSL or headteacher when they decide to refer. Never emailed automatically. */
export async function frontDoorEmail(laId: string | null | undefined) {
  if (!laId) return null;
  const row = await prisma.orgSetting.findUnique({ where: { organisationId_key: { organisationId: laId, key: FRONT_DOOR_SETTING } } });
  return row?.value || null;
}

/**
 * R1, changed by the 360 feedback (video 10): a safeguarding concern raised in school stays inside the school.
 *  - It goes to the school's designated safeguarding leads and the headteacher, straight away and whatever
 *    their alert settings. Nobody else is told: not other staff, not the family, not the council.
 *  - Nothing leaves the school automatically. Only the DSL or headteacher refers it on (to children's services,
 *    the LADO, the police and so on), and each referral or decision not to refer is recorded
 *    (see safeguarding-notifications.ts).
 *  - A concern raised by a social care provider's staff goes to that provider's Registered Care Manager
 *    instead, who decides on notifying the council's safeguarding team, CQC and others.
 * The concern itself is restricted (S4). Who it went to is kept on the concern and in the audit log.
 */
export async function routeSafeguardingConcern(concern: Concern, opts: { excludeUserIds?: string[]; providerOrgId?: string | null } = {}) {
  if (opts.providerOrgId) {
    const managers = (await careManagers(opts.providerOrgId)).filter((id) => id !== concern.raisedById);
    await notify(managers, "safeguarding", "Urgent: a safeguarding concern has been raised", `/app/pupils/${concern.pupilId}`);
    const routing = { careManagers: managers, noCareManagerNamed: managers.length === 0, dsl: [] as string[], heads: [] as string[], external: "NONE_AUTOMATIC" };
    await prisma.concern.update({ where: { id: concern.id }, data: { sensitivity: "S4", providerOrgId: opts.providerOrgId, routingJson: routing as unknown as Prisma.InputJsonValue } });
    await writeAudit({ tenantId: concern.tenantId, actorId: concern.raisedById, action: "SAFEGUARDING_ROUTED", entityType: "Concern", entityId: concern.id, after: routing });
    return routing;
  }
  const found = await safeguardingLeads(concern.tenantId);
  // R4: a concern about the headteacher never reaches the headteacher.
  const keep = (id: string) => !opts.excludeUserIds?.includes(id) && id !== concern.raisedById;
  const dsl = found.dslIds.filter(keep);
  const heads = found.headIds.filter(keep);
  await notify([...dsl, ...heads], "safeguarding", "Urgent: a safeguarding concern has been raised", `/app/pupils/${concern.pupilId}`);
  const routing = { dsl, heads, noDslNamed: !found.named, careManagers: [] as string[], external: "NONE_AUTOMATIC" };
  await prisma.concern.update({ where: { id: concern.id }, data: { sensitivity: "S4", routingJson: routing as unknown as Prisma.InputJsonValue } });
  await writeAudit({ tenantId: concern.tenantId, actorId: concern.raisedById, action: "SAFEGUARDING_ROUTED", entityType: "Concern", entityId: concern.id, after: routing });
  return routing;
}
