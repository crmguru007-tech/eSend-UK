import { NextResponse } from "next/server";
import { getSessionUser, hasRecentAuth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { INTERESTS, ORG_TYPES, csvCell } from "@/lib/website-enquiries";

/** Download every enquiry as CSV. Like other exports, it needs a recent password check (Q11). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SYSTEM_ADMIN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  const rows = await prisma.websiteEnquiry.findMany({ orderBy: { createdAt: "desc" } });
  const head = ["Received", "Status", "Name", "Email", "Phone", "Organisation", "Type", "Role", "Interest", "Pupils with EHCPs", "Message", "News opt-in", "Notes", "Reference"];
  const lines = rows.map((r) =>
    [r.createdAt, r.status, r.name, r.email, r.phone, r.organisation, ORG_TYPES[r.orgType as keyof typeof ORG_TYPES] ?? r.orgType, r.jobTitle, INTERESTS[r.interest as keyof typeof INTERESTS] ?? r.interest, r.pupilCount, r.message, r.marketingOptIn ? "Yes" : "No", r.notes, r.id.slice(-8).toUpperCase()]
      .map(csvCell)
      .join(",")
  );
  await writeAudit({ actorId: user.id, actorRole: user.role, action: "WEBSITE_ENQUIRIES_EXPORTED", entityType: "WebsiteEnquiry", after: { count: rows.length } });
  return new NextResponse([head.join(","), ...lines].join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="esend360-enquiries-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" },
  });
}
