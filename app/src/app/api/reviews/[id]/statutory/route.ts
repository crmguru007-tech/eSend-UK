import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { isParentPool } from "@/lib/rbac";
import { writeAudit } from "@/lib/audit";
import { addInvitation, INVITE_CATEGORIES, invitationLetter, meetingIcs, missingRequired, outcomeComparison, prefillInvitations, sendInvitations } from "@/lib/review-statutory";

async function packFor(userId: Parameters<typeof requirePupilAccess>[0], id: string) {
  const pack = await prisma.reviewPack.findUnique({ where: { id } });
  if (!pack) throw new AuthzError("NOT_FOUND", 404);
  const pupil = await requirePupilAccess(userId, pack.pupilId, "read");
  return { pack, pupil };
}

/** O2, O3, O11, O12: invitations, the outcome comparison and the meeting details. ?format=ics for a calendar file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const { pack, pupil } = await packFor(user, id);
    if (new URL(req.url).searchParams.get("format") === "ics") {
      if (!pack.meetingDate) throw new AuthzError("MEETING_DATE_REQUIRED", 400);
      return new NextResponse(meetingIcs({ id: pack.id, meetingDate: pack.meetingDate, meetingLink: pack.meetingLink, meetingLocation: pack.meetingLocation }), {
        headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="review-meeting.ics"', "Cache-Control": "private, no-store" },
      });
    }
    const family = isParentPool(user.role);
    const invitations = await prisma.reviewInvitation.findMany({ where: { reviewPackId: pack.id } });
    const actions = await prisma.actionItem.findMany({ where: { pupilId: pupil.id, reviewPackId: pack.id } });
    return NextResponse.json({
      invitations: invitations.map((i) => ({ ...i, email: family ? undefined : i.email, categoryLabel: INVITE_CATEGORIES[i.category as keyof typeof INVITE_CATEGORIES] ?? i.category })),
      missing: missingRequired(invitations.map((i) => i.category), pupil.rightsHolder),
      comparison: family ? null : await outcomeComparison(pack.id),
      letter: pack.meetingDate ? invitationLetter(pack.meetingDate, pack.meetingLocation, Boolean(pack.meetingLink)) : null,
      meeting: { date: pack.meetingDate, location: pack.meetingLocation, link: pack.meetingLink },
      actions,
      canManage: ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === pack.tenantId,
      canAddAsFamily: family,
    });
  });
}

/**
 * { action: "prefill" } | { action: "add", category, name, email? } | { action: "send", lateReason? }
 * | { action: "meeting", location?, link? } | { action: "addAction", title, ownerUserId, dueDate }
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const { pack, pupil } = await packFor(user, id);
    if (b.action === "prefill") return NextResponse.json({ added: await prefillInvitations(user, pack.id) });
    if (b.action === "add") return NextResponse.json({ invitation: await addInvitation(user, pack.id, { category: String(b.category || ""), name: String(b.name || ""), email: typeof b.email === "string" ? b.email : null }) });
    if (b.action === "send") {
      try {
        return NextResponse.json(await sendInvitations(user, pack.id, typeof b.lateReason === "string" ? b.lateReason : undefined));
      } catch (e) {
        if (e instanceof AuthzError && e.code.startsWith("MISSING_REQUIRED_INVITEES:")) return NextResponse.json({ error: "MISSING_REQUIRED_INVITEES", missing: e.code.split(":")[1].split(",") }, { status: 409 });
        throw e;
      }
    }
    const lead = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === pack.tenantId;
    if (!lead) throw new AuthzError("FORBIDDEN", 403);
    if (b.action === "meeting") {
      const link = typeof b.link === "string" && b.link.trim() ? b.link.trim() : null;
      if (link && !/^https:\/\/[^\s]+$/.test(link)) throw new AuthzError("LINK_MUST_BE_HTTPS", 400);
      const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { meetingLocation: cleanText(b.location, 200), meetingLink: link?.slice(0, 500) ?? null } });
      await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_MEETING_DETAILS_SET", entityType: "ReviewPack", entityId: pack.id });
      return NextResponse.json({ pack: { id: updated.id, meetingLocation: updated.meetingLocation, meetingLink: updated.meetingLink } });
    }
    if (b.action === "addAction") {
      const title = cleanText(b.title, 300);
      const due = new Date(String(b.dueDate || ""));
      if (!title || Number.isNaN(due.getTime())) throw new AuthzError("TITLE_AND_DUE_DATE_REQUIRED", 400);
      const owner = await prisma.user.findUnique({ where: { id: String(b.ownerUserId || "") } });
      if (!owner || owner.organisationId !== pack.tenantId) throw new AuthzError("OWNER_NOT_IN_SCHOOL", 400);
      const action = await prisma.actionItem.create({ data: { pupilId: pupil.id, tenantId: pupil.tenantId, title, ownerUserId: owner.id, dueDate: due, status: "OPEN", escalated: false, reviewPackId: pack.id, createdAt: new Date() } });
      return NextResponse.json({ action });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
