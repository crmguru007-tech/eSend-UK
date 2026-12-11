import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { decideExport, requestExport } from "@/lib/governance";

/** Q14: bulk exports need a second person. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!["DPO", "HEADTEACHER"].includes(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rows = await prisma.exportApproval.findMany({ where: { tenantId: user.organisationId } });
  return NextResponse.json({ approvals: rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()), me: user.id });
}

/** { action: "request", kind, reason } | { action: "decide", id, approve } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.action === "request") return NextResponse.json({ approval: await requestExport(user, b.kind === "SCHOOL_EXPORT" ? "SCHOOL_EXPORT" : "SCHOOL_EXPORT", cleanText(b.reason, 500) ?? "") });
    if (b.action === "decide") return NextResponse.json({ approval: await decideExport(user, String(b.id || ""), b.approve === true) });
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
