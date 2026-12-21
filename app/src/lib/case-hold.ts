import type { Pupil, Role } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { writeAudit } from "./audit";
import { notify } from "./notify";
import { cleanText } from "./input";

/**
 * P7: mediation or an appeal puts a legal hold on everything about the child. Disposal (K9) is refused while
 * a hold applies (lib/retention.ts blockers). Lifting needs a reason and is audited.
 * The home school's DPO, SENCo or head, or the child's LA, may place one; only the DPO or an LA admin lifts it.
 */
export const HOLD_KINDS = ["MEDIATION", "APPEAL", "OTHER"] as const;
const PLACERS: Role[] = ["DPO", "SENCO", "HEADTEACHER", "LA_USER", "LA_ADMIN"];
const LIFTERS: Role[] = ["DPO", "LA_ADMIN"];
const LA: Role[] = ["LA_USER", "LA_ADMIN"];

const home = (user: SessionUser, pupil: Pupil) => LA.includes(user.role) || user.organisationId === pupil.tenantId;

export async function holdsFor(user: SessionUser, pupil: Pupil) {
  if (!PLACERS.includes(user.role) || !home(user, pupil)) return { holds: [], canPlace: false, canLift: false };
  const holds = await prisma.caseHold.findMany({ where: { pupilId: pupil.id } });
  return {
    holds: holds.sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime()),
    canPlace: true,
    canLift: LIFTERS.includes(user.role),
  };
}

export async function placeHold(user: SessionUser, pupil: Pupil, b: Record<string, unknown>) {
  if (!PLACERS.includes(user.role) || !home(user, pupil)) throw new AuthzError("FORBIDDEN", 403);
  const kind = String(b.kind ?? "");
  if (!(HOLD_KINDS as readonly string[]).includes(kind)) throw new AuthzError("INVALID_KIND", 400);
  const reason = cleanText(b.reason, 1000);
  if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
  const hold = await prisma.caseHold.create({ data: { pupilId: pupil.id, tenantId: pupil.tenantId, kind, reason, reference: cleanText(b.reference, 200), openedById: user.id } });
  const dpos = await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: "DPO", accessRevokedAt: null } });
  await notify(dpos.map((d) => d.id).filter((id) => id !== user.id), "statutory", `A legal hold has been placed on a child's records (${kind.toLowerCase()})`, `/app/pupils/${pupil.id}`);
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "LEGAL_HOLD_PLACED", entityType: "CaseHold", entityId: hold.id, after: { kind, reason } });
  return hold;
}

export async function liftHold(user: SessionUser, pupil: Pupil, holdId: string, reasonIn: unknown) {
  if (!LIFTERS.includes(user.role) || !home(user, pupil)) throw new AuthzError("FORBIDDEN", 403);
  const hold = await prisma.caseHold.findUnique({ where: { id: holdId } });
  if (!hold || hold.pupilId !== pupil.id) throw new AuthzError("NOT_FOUND", 404);
  if (hold.liftedAt) throw new AuthzError("ALREADY_LIFTED", 409);
  const reason = cleanText(reasonIn, 1000);
  if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
  const lifted = await prisma.caseHold.update({ where: { id: hold.id }, data: { liftedAt: new Date(), liftedById: user.id, liftReason: reason } });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "LEGAL_HOLD_LIFTED", entityType: "CaseHold", entityId: hold.id, after: { reason } });
  return lifted;
}
