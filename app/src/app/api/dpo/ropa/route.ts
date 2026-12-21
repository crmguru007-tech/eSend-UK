import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { ropaCsv } from "@/lib/ropa";

/** Q18: download the school's records of processing activities as a spreadsheet (CSV). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!["DPO", "HEADTEACHER"].includes(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const org = await prisma.organisation.findUnique({ where: { id: user.organisationId } });
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "ROPA_EXPORTED", entityType: "Organisation", entityId: user.organisationId });
  return new NextResponse(ropaCsv(org?.name ?? "School"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="records-of-processing.csv"', "Cache-Control": "private, no-store" },
  });
}
