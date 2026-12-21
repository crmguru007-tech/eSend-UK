import { prisma } from "./db";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import { checkProvision } from "./section-f-check";

/**
 * 360 feedback (video 2): when a plan comes into force, check its wording. Unclear Section F items go to the
 * SENCo; unclear Section H (social care) items go to the SENCo and to the social care staff working with the
 * child, so each can ask the council to clarify before it leads to a dispute. Advisory: nothing is blocked.
 */
export async function flagUnclearWording(pupilId: string, planVersionId: string) {
  const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
  if (!pupil) return { education: 0, socialCare: 0 };
  const items = await prisma.provisionItem.findMany({ where: { pupilId, planVersionId } });
  const flagged = checkProvision(items).filter((c) => !c.ok);
  const education = flagged.filter((c) => c.section === "F").length;
  const socialCare = flagged.filter((c) => c.section === "H").length;
  const link = `/app/pupils/${pupilId}`;
  if (education + socialCare) {
    const sencos = await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: "SENCO", accessRevokedAt: null }, select: { id: true } });
    await notify(sencos.map((s) => s.id), "planVersion", `The new plan has ${education + socialCare} item(s) that may be unclear: check them and ask the council to clarify`, link);
  }
  if (socialCare) {
    const assigned = await prisma.pupilAssignment.findMany({ where: { pupilId, active: true }, select: { userId: true } });
    const social = assigned.length ? await prisma.user.findMany({ where: { id: { in: assigned.map((a) => a.userId) }, role: "SOCIAL_WORKER", accessRevokedAt: null }, select: { id: true } }) : [];
    await notify(social.map((s) => s.id), "planVersion", `The plan has ${socialCare} social care item(s) that may be unclear: check them and ask the council to clarify`, link);
  }
  await writeAudit({ tenantId: pupil.tenantId, action: "PLAN_WORDING_CHECKED", entityType: "EhcpVersion", entityId: planVersionId, after: { education, socialCare } });
  return { education, socialCare };
}
