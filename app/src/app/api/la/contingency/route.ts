import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { reauthRedirect } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { contingencyCsv, contingencyRows } from "@/lib/contingency";

/** W7: the LA admin downloads the open statutory steps and deadlines for the area, for use in an outage. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "LA_ADMIN" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const again = reauthRedirect(user, req);
  if (again) return again;
  const rows = await contingencyRows(user.organisationId);
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "CONTINGENCY_EXPORTED", entityType: "Organisation", entityId: user.organisationId, after: { rows: rows.length } });
  return new NextResponse(contingencyCsv(rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="statutory-deadlines.csv"', "Cache-Control": "private, no-store" },
  });
}
