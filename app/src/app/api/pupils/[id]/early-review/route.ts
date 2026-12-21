import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { decideEarlyReview, phaseTransfer, requestEarlyReview } from "@/lib/review-statutory";

/** O9 and O10: the phase transfer deadline and early review requests for a child. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "read");
    const requests = await prisma.earlyReviewRequest.findMany({ where: { pupilId: pupil.id } });
    const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
    const mayDecide = (["LA_USER", "LA_ADMIN"].includes(user.role) && school?.laId === user.organisationId) || (["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId);
    const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
    return NextResponse.json({
      phaseTransfer: plan ? phaseTransfer(pupil.yearGroup, pupil.dateOfBirth) : null,
      requests: requests.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      canRequest: user.role !== "PUPIL" && Boolean(plan),
      canDecide: mayDecide,
    });
  });
}

/** { action: "request", reason } | { action: "decide", requestId, agreed, note, meetingDate? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, id, "read");
    if (b.action === "request") {
      if (user.role === "PUPIL") throw new AuthzError("FORBIDDEN", 403);
      await requireFamilyWrite(user, pupil.id);
      const reason = cleanText(b.reason, 3000);
      if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
      return NextResponse.json({ request: await requestEarlyReview(user, pupil.id, pupil.tenantId, reason) });
    }
    if (b.action === "decide") {
      const r = await prisma.earlyReviewRequest.findUnique({ where: { id: String(b.requestId || "") } });
      if (!r || r.pupilId !== pupil.id) throw new AuthzError("NOT_FOUND", 404);
      return NextResponse.json({ request: await decideEarlyReview(user, r.id, b.agreed === true, cleanText(b.note, 2000) ?? "", b.meetingDate ? new Date(String(b.meetingDate)) : undefined) });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
