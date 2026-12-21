import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { createReport, addAddendum } from "@/lib/reports";
import { AuthzError, requirePupilAccess, requireReportAccess, withAuthz } from "@/lib/authz";

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    if (body.addendumTo) {
      const { report } = await requireReportAccess(user, body.addendumTo, "record");
      // Addenda extend your own report only.
      if (report.authorId !== user.id) throw new AuthzError("FORBIDDEN", 403);
      const ad = await addAddendum(report.id, user.id, String(body.body || ""));
      return NextResponse.json({ addendum: ad });
    }
    const pupil = await requirePupilAccess(user, body.pupilId, "record");
    try {
      const report = await createReport({
        pupilId: pupil.id,
        tenantId: pupil.tenantId,
        authorId: user.id,
        authorRole: user.role,
        frequency: body.frequency,
        periodStart: new Date(body.periodStart),
        periodEnd: new Date(body.periodEnd),
        body: String(body.body || ""),
        audience: body.audience || "SENCO_ONLY",
        reasonOverride: body.reasonOverride,
        sensitivity: body.sensitivity,
      });
      return NextResponse.json({ report });
    } catch (e) {
      const err = e as Error & { code?: string; reportId?: string };
      return NextResponse.json({ error: err.code || err.message, reportId: err.reportId }, { status: 400 });
    }
  });
}
