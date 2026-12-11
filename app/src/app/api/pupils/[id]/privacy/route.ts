import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { cleanText } from "@/lib/input";
import { accessLogForFamily, decideAccessRequest, raiseAccessRequest, whoCanSee, withdrawLinkConsent } from "@/lib/governance";

/**
 * Q5, Q6, Q8: who can see the record, who has looked at it, and the family's requests about access.
 * Families and the school's leaders see the list and the log; the council sees requests it may decide.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "read");
    const family = isParentPool(user.role);
    const lead = ["HEADTEACHER", "DPO", "SENCO"].includes(user.role) && user.organisationId === pupil.tenantId;
    const la = ["LA_USER", "LA_ADMIN"].includes(user.role);
    if (!family && !lead && !la) throw new AuthzError("FORBIDDEN", 403);
    const requests = await prisma.accessChangeRequest.findMany({ where: { pupilId: pupil.id, ...(family ? { raisedById: user.id } : {}) } });
    return NextResponse.json({
      whoCanSee: await whoCanSee(pupil.id),
      accessLog: family || lead ? (await accessLogForFamily(pupil.id)).slice(0, 200) : [],
      requests: requests.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      canDecide: lead || la,
      isFamily: family,
    });
  });
}

/** { action: "request", body } | { action: "query", entryId, body } | { action: "withdrawConsent", linkId, reason } | { action: "decide", requestId, agreed, note } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, id, "read");
    if (b.action === "decide") {
      const r = await prisma.accessChangeRequest.findUnique({ where: { id: String(b.requestId || "") } });
      if (!r || r.pupilId !== pupil.id) throw new AuthzError("NOT_FOUND", 404);
      const note = cleanText(b.note, 2000);
      if (!note) throw new AuthzError("NOTE_REQUIRED", 400);
      return NextResponse.json({ request: await decideAccessRequest(user, r.id, b.agreed === true, note) });
    }
    if (!isParentPool(user.role)) throw new AuthzError("FORBIDDEN", 403);
    await requireFamilyWrite(user, pupil.id);
    if (b.action === "request" || b.action === "query") {
      const text = cleanText(b.body, 3000);
      if (!text) throw new AuthzError("BODY_REQUIRED", 400);
      let body = text;
      if (b.action === "query") {
        const v = await prisma.auditEvent.findUnique({ where: { id: String(b.entryId || "") } });
        if (!v || v.entityId !== pupil.id || v.action !== "PUPIL_RECORD_VIEWED") throw new AuthzError("NOT_FOUND", 404);
        body = `Query about a view of the record on ${v.createdAt.toISOString().slice(0, 16).replace("T", " ")}: ${text}`;
      }
      return NextResponse.json({ request: await raiseAccessRequest(user, pupil.id, pupil.tenantId, body) });
    }
    if (b.action === "withdrawConsent") {
      await withdrawLinkConsent(user, pupil.id, String(b.linkId || ""), cleanText(b.reason, 300) || "No reason given");
      return NextResponse.json({ ok: true });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
