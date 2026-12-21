import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { reportBlocks, toDocx, toHtml } from "@/lib/review-export";
import { displayName } from "@/lib/pupils";
import { writeAudit } from "@/lib/audit";
import type { MeetingRecord } from "@/lib/review-cycle";

const LEADS = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"];

/**
 * O7: the review report as Word (?format=docx) or an accessible page to print or save as PDF.
 * The school's review leads can preview it once the meeting is recorded; after it is sent, the LA,
 * the family and everyone invited with an account can open it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pack = await prisma.reviewPack.findUnique({ where: { id: String(id) } });
    if (!pack) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, pack.pupilId, "read");
    if (!pack.meetingRecordJson) throw new AuthzError("MEETING_NOT_RECORDED", 409);
    const contributions = await prisma.reviewContribution.findMany({ where: { reviewPackId: pack.id } });
    const lead = LEADS.includes(user.role) && user.organisationId === pupil.tenantId;
    const recipient = user.role === "LA_USER" || user.role === "LA_ADMIN" || isParentPool(user.role) || contributions.some((c) => c.contributorUserId === user.id);
    if (!lead && !(pack.reportSentAt && recipient)) throw new AuthzError("FORBIDDEN", 403);
    const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
    const blocks = reportBlocks(pack.meetingRecordJson as unknown as MeetingRecord, {
      pupilName: displayName(pupil),
      yearGroup: pupil.yearGroup,
      planVersion: plan?.versionNumber ?? null,
      snapshot: (pack.snapshotJson ?? null) as Parameters<typeof reportBlocks>[1]["snapshot"],
      adviceReceived: contributions.filter((c) => c.status === "RECEIVED").map((c) => ({ from: c.contributor, receivedAt: c.receivedAt?.toISOString() ?? null })),
      decision: pack.laDecision ? { decision: pack.laDecision, at: pack.laDecisionAt?.toISOString() ?? null, note: pack.laDecisionNote } : null,
    });
    // 360 feedback (video 6): the report as drafted and signed off, its version and lock time, and the family's
    // and professionals' comments alongside it (they never change the report).
    if (pack.reportBody) {
      blocks.unshift({ h: 2, text: `Report${pack.reportVersion ? ` (version ${pack.reportVersion}${pack.reportLockedAt ? `, locked ${pack.reportLockedAt.toISOString().slice(0, 16).replace("T", " ")}` : ""})` : " (draft)"}` }, ...pack.reportBody.split(/\n{2,}/).map((p) => ({ p })));
    }
    const comments = await prisma.reviewReportComment.findMany({ where: { reviewPackId: pack.id }, orderBy: { createdAt: "asc" } });
    if (comments.length) {
      blocks.push({ h: 2, text: "Comments on the draft (recorded alongside the report)" });
      blocks.push({ table: { headers: ["From", "Date", "Comment"], rows: comments.map((c) => [c.authorName + (c.late ? " (late)" : ""), c.createdAt.toISOString().slice(0, 10), c.body]) } });
    }
    const title = "Annual review report";
    const format = new URL(req.url).searchParams.get("format") === "docx" ? "docx" : "html";
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "REVIEW_REPORT_EXPORTED", entityType: "ReviewPack", entityId: pack.id, after: { format } });
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (format === "docx") {
      return new NextResponse(new Uint8Array(toDocx(blocks, title)), {
        headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": 'attachment; filename="review-report.docx"' },
      });
    }
    return new NextResponse(toHtml(blocks, title), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } });
  });
}
