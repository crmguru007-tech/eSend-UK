import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { recordConsent } from "@/lib/trust";
import { CONSENT_PURPOSES, MEDIA_CONSENT, currentConsent, hideMediaForWithdrawnConsent } from "@/lib/attachments";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";

const RECORDERS = ["SENCO", "HEADTEACHER", "DPO"];

/** K7: current consent decisions for a pupil. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const consents = await Promise.all(
      Object.entries(CONSENT_PURPOSES).map(async ([purpose, label]) => {
        const c = await currentConsent(pupil.id, purpose);
        return { purpose, label, granted: c?.granted ?? null, at: c ? (c.withdrawnAt ?? c.grantedAt) : null };
      })
    );
    return NextResponse.json({ consents, canChange: isParentPool(user.role) || RECORDERS.includes(user.role) });
  });
}

/**
 * Give or withdraw: { purpose, granted, method?: "ONLINE" | "PAPER", evidenceNote? }. Paper consent (T6) is
 * recorded by school staff with a note of the evidence seen. Withdrawal adds a record; nothing is deleted. A parent with full access, or the SENCo, head or DPO on the family's behalf. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (!CONSENT_PURPOSES[b.purpose] || typeof b.granted !== "boolean") throw new AuthzError("INVALID_CONSENT", 400);
    const pupil = await requirePupilAccess(user, id, isParentPool(user.role) ? "full" : "home");
    if (isParentPool(user.role)) await requireFamilyWrite(user, pupil.id);
    else if (!RECORDERS.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const method = b.method === "PAPER" ? "PAPER" : "ONLINE";
    if (method === "PAPER" && isParentPool(user.role)) throw new AuthzError("PAPER_RECORDED_BY_SCHOOL", 400);
    const evidenceNote = method === "PAPER" ? cleanText(b.evidenceNote, 300) : null;
    if (method === "PAPER" && !evidenceNote) throw new AuthzError("EVIDENCE_REQUIRED", 400);
    const rec = await recordConsent({ pupilId: pupil.id, tenantId: pupil.tenantId, purpose: b.purpose, granted: b.granted, recordedById: user.id, method, evidenceNote });
    const hidden = !b.granted && b.purpose === MEDIA_CONSENT ? await hideMediaForWithdrawnConsent(pupil.id) : 0;
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: b.granted ? "CONSENT_GIVEN" : "CONSENT_WITHDRAWN", entityType: "ConsentRecord", entityId: rec.id, after: { purpose: b.purpose, method, mediaHidden: hidden } });
    return NextResponse.json({ consent: rec, mediaHidden: hidden });
  });
}
