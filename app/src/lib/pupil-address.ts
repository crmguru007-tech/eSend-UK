import { classAccess, type Viewer } from "./sensitivity";

/**
 * Q3 / S5: the pupil's address. An unrestricted address is read by anyone who can open the pupil. A
 * restricted one (for example a family in a refuge) is read only by the school's safeguarding leads, SENCo
 * and headteacher; everyone else sees "Restricted address", and it is left out of lists and transfers.
 */
export const RESTRICTED_ADDRESS = "Restricted address";

type AddressFields = { tenantId: string; address?: string | null; addressRestricted?: boolean | null };

export function maySeeAddress(v: Viewer, p: AddressFields) {
  if (!p.addressRestricted) return true;
  return classAccess(v, "S5", { pupilTenantId: p.tenantId }) === "full";
}

/** Who may change the address or its restriction: home-school SENCo, head, school admin (unrestricted only) or a DSL. */
export function mayEditAddress(v: Viewer, p: AddressFields) {
  const home = Boolean(v.organisationId) && v.organisationId === p.tenantId;
  if (!home) return false;
  if (maySeeAddress(v, p) && (v.role === "SENCO" || v.role === "HEADTEACHER" || v.isDsl)) return true;
  return v.role === "SCHOOL_ADMIN" && !p.addressRestricted;
}

/** Only the people who can read a restricted address may restrict or unrestrict it. */
export function mayRestrictAddress(v: Viewer, p: AddressFields) {
  return mayEditAddress(v, p) && classAccess(v, "S5", { pupilTenantId: p.tenantId }) === "full";
}

/** What this viewer sees for the address. */
export function addressFor(v: Viewer, p: AddressFields): { text: string | null; restricted: boolean; masked: boolean } {
  const restricted = Boolean(p.addressRestricted);
  if (!maySeeAddress(v, p)) return { text: p.address ? RESTRICTED_ADDRESS : null, restricted, masked: true };
  return { text: p.address ?? null, restricted, masked: false };
}

/** A pupil row with the address removed for viewers who may not read it (lists, JSON responses). */
export function withoutHiddenAddress<T extends AddressFields>(v: Viewer, p: T): T {
  const flags = maySeeStatusFlags(v, p) ? p : withoutStatusFlags(p);
  if (maySeeAddress(v, flags)) return flags;
  return { ...flags, address: p.address ? RESTRICTED_ADDRESS : null };
}

/** R6: looked-after and child protection flags: school leaders, the safeguarding lead and the council only. */
export function maySeeStatusFlags(v: Viewer, p: { tenantId: string }) {
  if (v.role === "LA_USER" || v.role === "LA_ADMIN") return true;
  return v.organisationId === p.tenantId && (v.isDsl === true || v.role === "SENCO" || v.role === "HEADTEACHER");
}

function withoutStatusFlags<T>(p: T): T {
  const copy = { ...(p as Record<string, unknown>) };
  for (const k of ["lookedAfter", "childProtectionPlan", "previouslyLookedAfter", "careLeaver", "statusFlagsUpdatedAt", "statusFlagsUpdatedById"]) delete copy[k];
  return copy as T;
}
