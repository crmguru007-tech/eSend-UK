import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { asJson, ReviewRuleError, validateMeetingRecord } from "@/lib/review-cycle";
import {
  commentOnReport,
  correctReport,
  draftReport,
  openForComment,
  recordAdvice,
  recordAttendance,
  requestAdvice,
  setChildViewsFormat,
  setNoteTaker,
  setSignOffDelegate,
  signOffReport,
  workflowView,
} from "@/lib/review-workflow";

/** 360 feedback (video 6): invitees, advice, the pack checklist, the note-taker and the report's steps. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => NextResponse.json(await workflowView(user, id)));
}

/**
 * { action: "requestAdvice" } | { action: "advice", invitationId, status, note? } | { action: "attendance", invitationId, attendance }
 * | { action: "noteTaker", userId } | { action: "recordMeeting", record } (the note-taker) | { action: "draft", body? }
 * | { action: "openComments" } | { action: "comment", body } | { action: "delegate", userId } | { action: "signOff" }
 * | { action: "correct", body, why } | { action: "childViews", contributionId, format, howGathered }
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    switch (b.action) {
      case "requestAdvice":
        return NextResponse.json(await requestAdvice(user, id));
      case "advice":
        return NextResponse.json({ invitation: await recordAdvice(user, String(b.invitationId || ""), b.status, b.note) });
      case "attendance":
        return NextResponse.json({ invitation: await recordAttendance(user, String(b.invitationId || ""), b.attendance) });
      case "noteTaker":
        return NextResponse.json({ pack: await setNoteTaker(user, id, String(b.userId || "")) });
      case "recordMeeting": {
        // The note-taker records the notes (a working record). School leads use the main review route.
        const pack = await prisma.reviewPack.findUnique({ where: { id } });
        if (!pack || pack.noteTakerUserId !== user.id) throw new AuthzError("FORBIDDEN", 403);
        if (pack.reportSentAt) throw new AuthzError("REPORT_ALREADY_SENT", 409);
        const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pack.pupilId } });
        const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
        const [outcomes, provision] = plan
          ? await Promise.all([prisma.outcome.findMany({ where: { planVersionId: plan.id } }), prisma.provisionItem.findMany({ where: { planVersionId: plan.id, isSchoolOnly: false } })])
          : [[], []];
        let record;
        try {
          record = validateMeetingRecord(b.record ?? {}, {
            yearGroup: pupil.yearGroup,
            outcomes: outcomes.map((o) => ({ ref: o.itemRef, wording: o.wording })),
            provision: provision.map((p) => ({ ref: p.itemRef, wording: p.wordingAsIssued })),
            recordedById: user.id,
          });
        } catch (e) {
          if (e instanceof ReviewRuleError) return NextResponse.json({ error: e.code, details: e.details }, { status: 400 });
          throw e;
        }
        const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { heldAt: new Date(record.heldAt), meetingRecordJson: asJson(record), recommendation: record.recommendation } });
        await writeAudit({ tenantId: pack.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_MEETING_RECORDED", entityType: "ReviewPack", entityId: pack.id, after: { byNoteTaker: true } });
        return NextResponse.json({ pack: updated });
      }
      case "draft":
        return NextResponse.json({ pack: await draftReport(user, id, b.body) });
      case "openComments":
        return NextResponse.json({ pack: await openForComment(user, id) });
      case "comment":
        return NextResponse.json({ comment: await commentOnReport(user, id, b.body) });
      case "delegate":
        return NextResponse.json({ pack: await setSignOffDelegate(user, id, b.userId ? String(b.userId) : null) });
      case "signOff":
        return NextResponse.json({ pack: await signOffReport(user, id) });
      case "correct":
        return NextResponse.json({ pack: await correctReport(user, id, b.body, b.why) });
      case "childViews":
        return NextResponse.json({ contribution: await setChildViewsFormat(user, String(b.contributionId || ""), b.format, b.howGathered) });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
