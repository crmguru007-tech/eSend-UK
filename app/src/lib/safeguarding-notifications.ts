import type { Concern } from "@prisma/client";
import { prisma } from "./db";
import { writeAudit } from "./audit";
import type { SessionUser } from "./auth";
import { AuthzError } from "./authz";
import { cleanText } from "./input";
import { viewerFor } from "./sensitivity-server";
import { frontDoorEmail } from "./safeguarding";
import { ladoEmail } from "./safeguarding-extra";

/**
 * 360 feedback (video 10): the record of who outside the school or care provider was told about a
 * safeguarding concern. Each body is a separate line with a date and a reference number, or the reason for
 * deciding not to notify it. That is the record inspectors usually ask to see.
 *
 * Only the school's DSL or headteacher records these for a concern raised in school, because only they send
 * anything outside the school. For a concern raised by a social care provider's staff, only the provider's
 * Registered Care Manager does (they notify the council's adult safeguarding team and CQC, and the police,
 * DBS and others as needed).
 */
export const NOTIFY_BODIES = {
  LA_CHILDRENS_SERVICES: "Local authority children's services (front door or MASH)",
  LA_ADULT_SAFEGUARDING: "Local authority adult safeguarding team",
  LADO: "Local authority designated officer (LADO)",
  CQC: "CQC (statutory notification)",
  POLICE: "Police",
  DBS: "Disclosure and Barring Service (DBS)",
  COMMISSIONER: "Commissioner",
  FAMILY_ADVOCATE: "Family or advocate",
  OTHER: "Other (named in the reference)",
} as const;
export type NotifyBody = keyof typeof NOTIFY_BODIES;

/** The checklist each kind of organisation starts from. Others can still be added. */
export const SCHOOL_CHECKLIST: NotifyBody[] = ["LA_CHILDRENS_SERVICES", "LADO", "POLICE", "FAMILY_ADVOCATE"];
export const PROVIDER_CHECKLIST: NotifyBody[] = ["LA_ADULT_SAFEGUARDING", "CQC", "POLICE", "DBS", "COMMISSIONER", "FAMILY_ADVOCATE"];

/** May this person decide on and record outside notifications for this concern? */
export async function mayNotifyOutside(user: SessionUser, concern: Concern) {
  if (concern.type !== "SAFEGUARDING_ROUTE") return false;
  if (concern.providerOrgId) {
    if (user.organisationId !== concern.providerOrgId) return false;
    const row = await prisma.user.findUnique({ where: { id: user.id }, select: { registeredCareManager: true } });
    return row?.registeredCareManager === true;
  }
  if (user.organisationId !== concern.tenantId) return false;
  // Held back from them (a concern about the headteacher): not theirs to handle.
  const held = await prisma.recordHold.findFirst({ where: { hiddenFromUserId: user.id, entityType: "concern", entityId: concern.id, liftedAt: null } });
  if (held) return false;
  return (await viewerFor(user)).isDsl === true;
}

async function concernFor(user: SessionUser, concernId: string) {
  const concern = await prisma.concern.findUnique({ where: { id: String(concernId || "") } });
  if (!concern || !(await mayNotifyOutside(user, concern))) throw new AuthzError("NOT_FOUND", 404);
  return concern;
}

export async function notificationsFor(user: SessionUser, concernId: string) {
  const concern = await concernFor(user, concernId);
  const rows = await prisma.safeguardingNotification.findMany({ where: { concernId: concern.id }, orderBy: { recordedAt: "asc" } });
  const school = await prisma.organisation.findUnique({ where: { id: concern.tenantId } });
  const routing = (concern.routingJson ?? {}) as Record<string, unknown>;
  return {
    provider: Boolean(concern.providerOrgId),
    checklist: concern.providerOrgId ? PROVIDER_CHECKLIST : routing.aboutAdult ? (["LADO", ...SCHOOL_CHECKLIST.filter((b) => b !== "LADO")] as NotifyBody[]) : SCHOOL_CHECKLIST,
    bodies: NOTIFY_BODIES,
    // Addresses the council gave, to make a referral easier. eSEND never sends to them by itself.
    contacts: concern.providerOrgId ? {} : { LA_CHILDRENS_SERVICES: await frontDoorEmail(school?.laId), LADO: await ladoEmail(school?.laId) },
    notifications: rows,
  };
}

/** { body, decision: NOTIFIED | NOT_NOTIFIED, notifiedAt?, reference?, reason? } */
export async function recordNotification(user: SessionUser, concernId: string, b: Record<string, unknown>) {
  const concern = await concernFor(user, concernId);
  const body = String(b.body ?? "");
  if (!(body in NOTIFY_BODIES)) throw new AuthzError("INVALID_BODY", 400);
  const decision = b.decision === "NOT_NOTIFIED" ? "NOT_NOTIFIED" : b.decision === "NOTIFIED" ? "NOTIFIED" : null;
  if (!decision) throw new AuthzError("DECISION_REQUIRED", 400);
  const reference = cleanText(b.reference, 200);
  const reason = cleanText(b.reason, 2000);
  let notifiedAt: Date | null = null;
  if (decision === "NOTIFIED") {
    notifiedAt = b.notifiedAt ? new Date(String(b.notifiedAt)) : new Date();
    if (Number.isNaN(notifiedAt.getTime()) || notifiedAt > new Date()) throw new AuthzError("INVALID_DATE", 400);
  } else if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
  const row = await prisma.safeguardingNotification.create({
    data: { concernId: concern.id, pupilId: concern.pupilId, tenantId: concern.tenantId, orgId: concern.providerOrgId ?? concern.tenantId, body, decision, notifiedAt, reference, reason, recordedById: user.id },
  });
  await writeAudit({ tenantId: concern.tenantId, actorId: user.id, actorRole: user.role, action: "SAFEGUARDING_OUTSIDE_NOTIFICATION", entityType: "Concern", entityId: concern.id, after: { body, decision, hasReference: Boolean(reference) } });
  return row;
}
