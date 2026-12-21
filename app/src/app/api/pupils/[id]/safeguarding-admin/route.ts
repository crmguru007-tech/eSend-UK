import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { holdsFor, LAWFUL_BASES, liftHold, mayManageFlags, placeHold, recordShare, setStatusFlags, sharesFor, STATUS_FLAGS } from "@/lib/safeguarding-extra";

/** R3, R6, R7: care and protection flags, safeguarding holds and the sharing log, for those cleared to see them. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "read");
    const flagsAllowed = await mayManageFlags(user, pupil);
    const holds = await holdsFor(user, pupil.id).catch(() => null);
    const shares = await sharesFor(user, pupil.id).catch(() => null);
    if (!flagsAllowed && !holds && !shares) throw new AuthzError("FORBIDDEN", 403);
    let people: { id: string; name: string; role: string }[] = [];
    if (holds) {
      const assigned = await prisma.pupilAssignment.findMany({ where: { pupilId: pupil.id } });
      const links = await prisma.caseLink.findMany({ where: { pupilId: pupil.id } });
      const parents = await prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id } });
      const ids = [...assigned.map((a) => a.userId), ...links.map((l) => l.userId), ...parents.map((p) => p.parentUserId)];
      const staff = await prisma.user.findMany({ where: { OR: [{ id: { in: ids } }, { organisationId: pupil.tenantId }] } });
      people = staff.filter((s) => s.id !== user.id && s.role !== "SYSTEM_ADMIN").map((s) => ({ id: s.id, name: s.name, role: s.role }));
    }
    return NextResponse.json({
      flags: flagsAllowed ? { lookedAfter: pupil.lookedAfter, childProtectionPlan: pupil.childProtectionPlan, previouslyLookedAfter: pupil.previouslyLookedAfter, careLeaver: pupil.careLeaver } : null,
      flagLabels: STATUS_FLAGS,
      holds,
      shares,
      people,
      lawfulBases: LAWFUL_BASES,
    });
  });
}

/**
 * { action: "flags", flags } | { action: "hold", entityType, entityId?, hiddenFromUserId, reason } | { action: "lift", holdId }
 * | { action: "share", concernId?, sharedWith, what, decision, reason, lawfulBasis }
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, id, "read");
    if (b.action === "flags") return NextResponse.json(await setStatusFlags(user, pupil.id, b.flags ?? {}));
    if (b.action === "hold") return NextResponse.json({ hold: await placeHold(user, pupil.id, { entityType: String(b.entityType || ""), entityId: b.entityId ? String(b.entityId) : null, hiddenFromUserId: String(b.hiddenFromUserId || ""), reason: cleanText(b.reason, 1000) ?? "" }) });
    if (b.action === "lift") {
      await liftHold(user, String(b.holdId || ""));
      return NextResponse.json({ ok: true });
    }
    if (b.action === "share") {
      return NextResponse.json({
        share: await recordShare(user, pupil.id, {
          concernId: b.concernId ? String(b.concernId) : null,
          sharedWith: cleanText(b.sharedWith, 300) ?? "",
          what: cleanText(b.what, 1000) ?? "",
          decision: b.decision === "NOT_SHARED" ? "NOT_SHARED" : "SHARED",
          reason: cleanText(b.reason, 2000) ?? "",
          lawfulBasis: String(b.lawfulBasis || ""),
        }),
      });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
