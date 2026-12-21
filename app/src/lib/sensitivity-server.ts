import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { currentConsent } from "./attachments";
import { classAccess, MH_DETAIL_CONSENT, maskedText, type Viewer } from "./sensitivity";

/**
 * The viewer as the sensitivity rules see them. `isDsl` means "receives and reads the school's safeguarding
 * concerns": the named designated safeguarding leads and, since the 360 feedback (video 10), the headteacher
 * too. They are kept as separate people (a headteacher cannot be named DSL), but both are told of every
 * concern raised in school, and only they may send anything outside the school. A record held back from the
 * headteacher (a concern about them) stays hidden from them through the hold.
 */
export async function viewerFor(user: Pick<SessionUser, "id" | "role" | "organisationId">): Promise<Viewer> {
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { designatedSafeguardingLead: true, registeredCareManager: true } });
  const isDsl = row?.designatedSafeguardingLead === true || (user.role === "HEADTEACHER" && Boolean(user.organisationId));
  return { id: user.id, role: user.role, organisationId: user.organisationId, isDsl, isCareManager: row?.registeredCareManager === true };
}

export async function hasNamedDsl(schoolId: string) {
  return Boolean(await prisma.user.findFirst({ where: { organisationId: schoolId, designatedSafeguardingLead: true, accessRevokedAt: null } }));
}

/**
 * Who a safeguarding concern raised in school goes to (360 feedback, video 10): the named DSLs and the
 * headteacher(s). Nobody outside the school; they decide whether to refer it on.
 */
export async function safeguardingLeads(schoolId: string) {
  const dsl = await prisma.user.findMany({ where: { organisationId: schoolId, designatedSafeguardingLead: true, accessRevokedAt: null }, select: { id: true } });
  const heads = await prisma.user.findMany({ where: { organisationId: schoolId, role: "HEADTEACHER", accessRevokedAt: null }, select: { id: true } });
  return { ids: [...new Set([...dsl.map((u) => u.id), ...heads.map((u) => u.id)])], dslIds: dsl.map((u) => u.id), headIds: heads.map((u) => u.id), named: dsl.length > 0 };
}

/** A social care provider's Registered Care Managers (360 feedback, video 10). */
export async function careManagers(orgId: string) {
  const rows = await prisma.user.findMany({ where: { organisationId: orgId, registeredCareManager: true, accessRevokedAt: null }, select: { id: true } });
  return rows.map((r) => r.id);
}

export async function mhDetailConsent(pupilId: string) {
  const c = await currentConsent(pupilId, MH_DETAIL_CONSENT);
  return Boolean(c?.granted && !c.withdrawnAt);
}

/**
 * Apply a record's class for this viewer: null when they must not know it exists, otherwise the text they
 * may read (full, summary or a "restricted" placeholder) and whether it was cut down.
 */
export function readableText(v: Viewer, rec: { sensitivity?: string | null; authorId?: string | null; body: string; summary?: string | null }, ctx: { pupilTenantId: string; mhDetailConsent?: boolean }) {
  const access = classAccess(v, rec.sensitivity, { pupilTenantId: ctx.pupilTenantId, authorId: rec.authorId, mhDetailConsent: ctx.mhDetailConsent });
  if (access === "none") return null;
  if (access === "full") return { text: rec.body, restricted: false, access };
  if (access === "summary" && rec.summary) return { text: `Summary: ${rec.summary}`, restricted: true, access };
  return { text: maskedText(rec.sensitivity), restricted: true, access };
}
