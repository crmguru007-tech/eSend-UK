import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { isStatus, withoutIpHash } from "@/lib/website-enquiries";

type Ctx = { params: Promise<{ id: string }> };

async function admin() {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 }) };
  if (user.role !== "SYSTEM_ADMIN") return { error: NextResponse.json({ error: "FORBIDDEN" }, { status: 403 }) };
  return { user };
}

/** Move an enquiry along (NEW → CONTACTED → QUALIFIED → CLOSED, or SPAM) and keep internal notes. */
export async function PATCH(req: Request, ctx: Ctx) {
  const a = await admin();
  if (a.error) return a.error;
  const { id } = await ctx.params;
  const existing = await prisma.websiteEnquiry.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const b = await req.json().catch(() => ({}));
  const data: { status?: string; notes?: string | null; handledById?: string; handledAt?: Date } = {};
  if (b.status !== undefined) {
    if (!isStatus(b.status)) return NextResponse.json({ error: "INVALID_STATUS" }, { status: 400 });
    data.status = b.status;
  }
  if (b.notes !== undefined) {
    if (b.notes !== "" && b.notes !== null && !cleanText(b.notes, 5000)) return NextResponse.json({ error: "NOTES_TOO_LONG" }, { status: 400 });
    data.notes = cleanText(b.notes, 5000);
  }
  if (!Object.keys(data).length) return NextResponse.json({ error: "NOTHING_TO_CHANGE" }, { status: 400 });
  data.handledById = a.user.id;
  data.handledAt = new Date();
  const enquiry = withoutIpHash(await prisma.websiteEnquiry.update({ where: { id }, data }));
  await writeAudit({ actorId: a.user.id, actorRole: a.user.role, action: "WEBSITE_ENQUIRY_UPDATED", entityType: "WebsiteEnquiry", entityId: id, before: { status: existing.status }, after: { status: enquiry.status, notesChanged: b.notes !== undefined } });
  return NextResponse.json({ enquiry });
}

/** Erase an enquiry, for example when the visitor asks us to delete their details. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const a = await admin();
  if (a.error) return a.error;
  const { id } = await ctx.params;
  const existing = await prisma.websiteEnquiry.findUnique({ where: { id }, select: { id: true, status: true } });
  if (!existing) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  await prisma.websiteEnquiry.delete({ where: { id } });
  // The audit entry keeps no contact details, only that an enquiry was erased.
  await writeAudit({ actorId: a.user.id, actorRole: a.user.role, action: "WEBSITE_ENQUIRY_ERASED", entityType: "WebsiteEnquiry", entityId: id, before: { status: existing.status } });
  return NextResponse.json({ ok: true });
}
