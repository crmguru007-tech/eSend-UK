import { NextResponse } from "next/server";
import { councilFor, councilModeForPupil, laScreensEnabled } from "@/lib/council";
import { notify } from "@/lib/notify";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { computeStatutoryDates, createReviewPack, refreshContributionStatuses, sendQuestionnaires } from "@/lib/reviews";
import { circulate, lockOnSend, readyToSend, receiveAsAddendum, signOffReport } from "@/lib/review-workflow";
import { prisma } from "@/lib/db";
import { AuthzError, PROFESSIONAL_ROLES, requirePupilAccess, requireReviewPackAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { getSettings } from "@/lib/settings";
import { asJson, ReviewRuleError, validateMeetingRecord } from "@/lib/review-cycle";
import { mayDecide } from "@/lib/authz";

const REVIEW_ROLES = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"];
const KINDS = ["PARENT", "PUPIL", "SCHOOL", "PROFESSIONAL"];

function date(v: unknown, field: string) {
  const d = typeof v === "string" && v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) throw new AuthzError(`INVALID_${field}`, 400);
  return d;
}

/** A contributor slot; an account, if named, must be a parent of this pupil or someone who works with them. */
async function contributorData(user: SessionUser, pupilId: string, c: Record<string, unknown>) {
  const name = cleanText(c.name, 120);
  if (!name) throw new AuthzError("CONTRIBUTOR_NAME_REQUIRED", 400);
  const kind = KINDS.includes(String(c.kind)) ? String(c.kind) : "PROFESSIONAL";
  let contributorUserId: string | undefined;
  if (c.userId) {
    const id = String(c.userId);
    const link = await prisma.parentPupilLink.findFirst({ where: { pupilId, parentUserId: id } });
    const assigned = await prisma.pupilAssignment.findFirst({ where: { pupilId, userId: id, active: true } });
    const colleague = await prisma.user.findFirst({ where: { id, organisationId: user.organisationId ?? "__none__" } });
    if (!link && !assigned && !colleague) throw new AuthzError("INVALID_CONTRIBUTOR", 400);
    contributorUserId = id;
  }
  return { contributor: name, kind, status: "OUTSTANDING", contributorUserId, dueDate: c.dueDate ? date(c.dueDate, "DUE_DATE") : null };
}

/**
 * O7: who receives the review report: the LA officers working with the pupil (or the LA's admins when none
 * is assigned), the family, and everyone invited who has an account.
 */
async function reportRecipients(pupilId: string, tenantId: string, invited: (string | null)[]) {
  const school = await prisma.organisation.findUnique({ where: { id: tenantId } });
  const laUsers = school?.laId ? await prisma.user.findMany({ where: { organisationId: school.laId, role: { in: ["LA_USER", "LA_ADMIN"] }, accessRevokedAt: null } }) : [];
  const assigned = new Set((await prisma.pupilAssignment.findMany({ where: { pupilId, active: true } })).map((a) => a.userId));
  const caseOfficers = laUsers.filter((u) => assigned.has(u.id));
  const la = caseOfficers.length ? caseOfficers : laUsers.filter((u) => u.role === "LA_ADMIN");
  const parentIds = (await prisma.parentPupilLink.findMany({ where: { pupilId } })).map((l) => l.parentUserId);
  const ids = [...new Set([...la.map((u) => u.id), ...parentIds, ...invited.filter((x): x is string => Boolean(x))])];
  return ids.length ? prisma.user.findMany({ where: { id: { in: ids }, accessRevokedAt: null }, select: { id: true, name: true, role: true } }) : [];
}

/** Review packs for a pupil (?pupilId=). Families and professionals see the packs they are asked to contribute to. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "full");
    const packs = await prisma.reviewPack.findMany({ where: { pupilId: pupil.id }, include: { contributions: true } });
    for (const p of packs) await refreshContributionStatuses(p.id);
    const fresh = await prisma.reviewPack.findMany({ where: { pupilId: pupil.id }, include: { contributions: true } });
    const lead = REVIEW_ROLES.includes(user.role) && user.organisationId === pupil.tenantId;
    const la = user.role === "LA_USER" || user.role === "LA_ADMIN";
    // O7: once the report is sent, the LA and the family see the review's record, report and decision.
    // Invited professionals see the packs they contribute to. Only the school and LA see the circulated pack.
    const visible = lead
      ? fresh
      : fresh
          .filter((p) => p.contributions.some((c) => c.contributorUserId === user.id) || (p.reportSentAt && (la || isParentPool(user.role))))
          .map((p) => ({
            ...p,
            snapshotJson: isParentPool(user.role) || PROFESSIONAL_ROLES.includes(user.role) ? null : p.snapshotJson,
            meetingRecordJson: p.reportSentAt ? p.meetingRecordJson : null,
            contributions: la ? p.contributions : p.contributions.filter((c) => c.contributorUserId === user.id),
          }));
    visible.sort((a, b) => (b.meetingDate?.getTime() ?? 0) - (a.meetingDate?.getTime() ?? 0));
    // H2: files sent with each visible contribution.
    const ids = new Set(visible.flatMap((p) => p.contributions.map((c) => c.id)));
    const attachments = await prisma.attachment.findMany({ where: { pupilId: pupil.id, kind: "REVIEW_CONTRIBUTION", hiddenAt: null } });
    const files: Record<string, { id: string; filename: string }[]> = {};
    for (const a of attachments) if (a.ownerId && ids.has(a.ownerId)) (files[a.ownerId] ??= []).push({ id: a.id, filename: a.filename });
    const laDecide = la && (await mayDecide(user)) && laScreensEnabled((await councilModeForPupil(pupil.id)).mode);
    return NextResponse.json({ packs: visible, lead, files, laDecide });
  });
}

/**
 * action: "create" { pupilId, meetingDate, contributors[] } (I1, I2) | "addContributor" { packId, contributor }
 * | "freeze" { packId } (I3) | "postpone" { packId, meetingDate, reason } (I7) | "decisionLetter" { packId, date } (I6)
 * | "receive" { contributionId, body } (SENCo records a contribution received another way)
 * | "recordMeeting" { packId, record } (O6) | "sendReport" { packId } (O7).
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!REVIEW_ROLES.includes(user.role)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const action = body.action ?? (body.freezeId ? "freeze" : body.refreshId ? "refresh" : "create");
    const audit = (tenantId: string, entityId: string, what: string, after?: unknown) =>
      writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: what, entityType: "ReviewPack", entityId, after });

    if (action === "create") {
      const pupil = await requirePupilAccess(user, body.pupilId, "home");
      const meetingDate = date(body.meetingDate, "MEETING_DATE");
      const slots = Array.isArray(body.contributors) ? await Promise.all(body.contributors.map((c: Record<string, unknown>) => contributorData(user, pupil.id, c ?? {}))) : [];
      const pack = await createReviewPack({ pupilId: pupil.id, tenantId: pupil.tenantId, meetingDate, createdById: user.id });
      for (const s of slots) await prisma.reviewContribution.create({ data: { reviewPackId: pack.id, ...s } });
      await notify(slots.map((s) => s.contributorUserId), "review", "You have been asked to contribute to a review", `/app/pupils/${pupil.id}`);
      // O4: questionnaires go out with the invitation.
      const asked = await sendQuestionnaires(pack);
      await notify(asked, "review", "A short questionnaire for the review is waiting for you", `/app/pupils/${pupil.id}`);
      await audit(pupil.tenantId, pack.id, "REVIEW_CREATED", { meetingDate, contributors: slots.length, questionnaires: asked.length });
      return NextResponse.json({ pack });
    }

    if (action === "receive") {
      const c = await prisma.reviewContribution.findUnique({ where: { id: String(body.contributionId || "") } });
      if (!c) throw new AuthzError("NOT_FOUND", 404);
      const { pack } = await requireReviewPackAccess(user, c.reviewPackId, "home");
      const text = cleanText(body.body, 20_000);
      if (!text) throw new AuthzError("BODY_REQUIRED", 400);
      // 360 feedback (video 6): after the pack has gone out, a late document is issued as a marked addendum.
      if (pack.status === "FROZEN") {
        await receiveAsAddendum(user, c.id, text);
        return NextResponse.json({ ok: true, addendum: true });
      }
      await prisma.reviewContribution.update({ where: { id: c.id }, data: { body: text, status: "RECEIVED", receivedAt: new Date(), submittedById: user.id } });
      return NextResponse.json({ ok: true });
    }

    const packId = String(body.packId ?? body.freezeId ?? body.refreshId ?? "");
    const { pack, pupil } = await requireReviewPackAccess(user, packId, "home");
    switch (action) {
      case "refresh":
        await refreshContributionStatuses(pack.id);
        return NextResponse.json({ ok: true });
      case "freeze": {
        // 360 feedback (video 6): confirm the redaction and permissions check, lock a dated version and log who
        // received it. { redactionChecked: true }
        const frozen = await circulate(user, pack.id, body);
        await audit(pupil.tenantId, pack.id, "REVIEW_FROZEN");
        return NextResponse.json({ pack: frozen });
      }
      case "addContributor": {
        if (pack.status === "FROZEN") throw new AuthzError("PACK_FROZEN", 409);
        const slot = await contributorData(user, pupil.id, body.contributor ?? {});
        const c = await prisma.reviewContribution.create({ data: { reviewPackId: pack.id, ...slot } });
        await notify([slot.contributorUserId], "review", "You have been asked to contribute to a review", `/app/pupils/${pupil.id}`);
        return NextResponse.json({ contribution: c });
      }
      case "postpone": {
        const meetingDate = date(body.meetingDate, "MEETING_DATE");
        const reason = cleanText(body.reason, 500);
        if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
        const updated = await prisma.reviewPack.update({
          where: { id: pack.id },
          data: { meetingDate, ...computeStatutoryDates(meetingDate, await getSettings(pupil.tenantId)), postponedFrom: pack.postponedFrom ?? pack.meetingDate, postponedReason: reason },
        });
        await audit(pupil.tenantId, pack.id, "REVIEW_POSTPONED", { from: pack.meetingDate, to: meetingDate, reason });
        return NextResponse.json({ pack: updated });
      }
      case "setAttendance": {
        // O5: attendance for the review period, entered by the school until the MIS link exists (W2).
        if (pack.status === "FROZEN") throw new AuthzError("PACK_FROZEN", 409);
        if (body.fromMis === true) {
          // W2: take the figure the MIS link last brought in.
          const s = await prisma.attainmentSummary.findUnique({ where: { pupilId: pupil.id } });
          if (!s || s.attendanceSource !== "MIS" || s.attendancePercent == null) throw new AuthzError("NO_MIS_ATTENDANCE", 409);
          const synced = s.attendanceSyncedAt ? new Date(s.attendanceSyncedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London" }) : "";
          const attendance = { percent: s.attendancePercent, period: s.attendancePeriod || "", source: `School MIS${synced ? `, read ${synced}` : ""}` };
          const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { attendanceJson: attendance } });
          await audit(pupil.tenantId, pack.id, "REVIEW_ATTENDANCE_SET", attendance);
          return NextResponse.json({ pack: updated });
        }
        const percent = Number(body.percent);
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new AuthzError("INVALID_PERCENT", 400);
        const period = cleanText(body.period, 100);
        if (!period) throw new AuthzError("PERIOD_REQUIRED", 400);
        const attendance = { percent: Math.round(percent * 10) / 10, period, source: cleanText(body.source, 100) || "Entered by the school from its register" };
        const updated = await prisma.reviewPack.update({ where: { id: pack.id }, data: { attendanceJson: attendance } });
        await audit(pupil.tenantId, pack.id, "REVIEW_ATTENDANCE_SET", attendance);
        return NextResponse.json({ pack: updated });
      }
      case "recordMeeting": {
        // O6: the review chair (SENCo or head) records the meeting. It can be corrected until the report is sent.
        if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
        if (pack.reportSentAt) throw new AuthzError("REPORT_ALREADY_SENT", 409);
        const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
        const [outcomes, provision] = plan
          ? await Promise.all([
              prisma.outcome.findMany({ where: { planVersionId: plan.id } }),
              prisma.provisionItem.findMany({ where: { planVersionId: plan.id, isSchoolOnly: false } }),
            ])
          : [[], []];
        let record;
        try {
          record = validateMeetingRecord(body.record ?? {}, {
            yearGroup: pupil.yearGroup,
            outcomes: outcomes.map((o) => ({ ref: o.itemRef, wording: o.wording })),
            provision: provision.map((p) => ({ ref: p.itemRef, wording: p.wordingAsIssued })),
            recordedById: user.id,
          });
        } catch (e) {
          if (e instanceof ReviewRuleError) return NextResponse.json({ error: e.code, details: e.details }, { status: 400 });
          throw e;
        }
        const updated = await prisma.reviewPack.update({
          where: { id: pack.id },
          data: { heldAt: new Date(record.heldAt), meetingRecordJson: asJson(record), recommendation: record.recommendation },
        });
        await audit(pupil.tenantId, pack.id, "REVIEW_MEETING_RECORDED", { heldAt: record.heldAt, recommendation: record.recommendation });
        return NextResponse.json({ pack: updated });
      }
      case "sendReport": {
        // O7: send the report to the LA and everyone invited. Recipients get a link only.
        if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
        if (!pack.meetingRecordJson || !pack.heldAt) throw new AuthzError("MEETING_NOT_RECORDED", 409);
        if (pack.reportSentAt) throw new AuthzError("REPORT_ALREADY_SENT", 409);
        // 360 feedback (video 6): the report is drafted, out for comment, and signed off by the headteacher (or
        // their delegate) before it goes. The headteacher can sign off and send in one step once comments close.
        if (!readyToSend(pack)) {
          if (user.role !== "HEADTEACHER") throw new AuthzError("REPORT_NOT_SIGNED_OFF", 409);
          await signOffReport(user, pack.id);
        }
        const invited = await prisma.reviewContribution.findMany({ where: { reviewPackId: pack.id } });
        const recipients = await reportRecipients(pupil.id, pupil.tenantId, invited.map((c) => c.contributorUserId));
        const now = new Date();
        const updated = await prisma.reviewPack.update({
          where: { id: pack.id },
          data: { reportSentAt: now, reportSentById: user.id, reportRecipientsJson: recipients.map((r) => ({ id: r.id, name: r.name, role: r.role })), ...lockOnSend(pack, now) },
        });
        await notify(recipients.map((r) => r.id), "review", "An annual review report has been sent", `/app/pupils/${pupil.id}`);
        await audit(pupil.tenantId, pack.id, "REVIEW_REPORT_SENT", { recipients: recipients.length });
        return NextResponse.json({ pack: updated, recipients: recipients.length });
      }
      case "decisionLetter": {
        const d = date(body.date, "DATE");
        const updated = await (await councilFor(pupil.id)).decisionLetter(user, pack, d);
        await audit(pupil.tenantId, pack.id, "DECISION_LETTER_RECORDED", { date: d });
        return NextResponse.json({ pack: updated });
      }
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
