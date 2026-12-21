import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { SERVICE_TYPES } from "@/lib/advice-rules";

/** U8: the LA's provider directory. LA staff read their own; LA admins keep it. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if ((user.role !== "LA_USER" && user.role !== "LA_ADMIN") || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const services = await prisma.serviceDirectoryEntry.findMany({ where: { laId: user.organisationId } });
  return NextResponse.json({ services: services.sort((a, b) => a.name.localeCompare(b.name)), canEdit: user.role === "LA_ADMIN" });
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** { id?, name, serviceType, leadName, leadEmail, contacts?: [{ name, email }], area?, active? } */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "LA_ADMIN" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const name = cleanText(b.name, 200);
    const leadName = cleanText(b.leadName, 200);
    const leadEmail = String(b.leadEmail || "").trim().toLowerCase();
    if (!name || !leadName || !EMAIL.test(leadEmail)) throw new AuthzError("NAME_AND_LEAD_REQUIRED", 400);
    if (!(SERVICE_TYPES as readonly string[]).includes(b.serviceType)) throw new AuthzError("INVALID_SERVICE_TYPE", 400);
    const contacts = (Array.isArray(b.contacts) ? b.contacts : [])
      .map((c: Record<string, unknown>) => ({ name: cleanText(c?.name, 200), email: String(c?.email || "").trim().toLowerCase() }))
      .filter((c: { name: string | null; email: string }) => c.name && EMAIL.test(c.email))
      .slice(0, 20);
    const data = { name: name as string, serviceType: String(b.serviceType), leadName: leadName as string, leadEmail, contactsJson: contacts as Prisma.InputJsonValue, area: cleanText(b.area, 200), active: b.active !== false };
    let entry;
    if (b.id) {
      const existing = await prisma.serviceDirectoryEntry.findUnique({ where: { id: String(b.id) } });
      if (!existing || existing.laId !== user.organisationId) throw new AuthzError("NOT_FOUND", 404);
      entry = await prisma.serviceDirectoryEntry.update({ where: { id: existing.id }, data });
    } else entry = await prisma.serviceDirectoryEntry.create({ data: { ...data, laId: user.organisationId as string } });
    await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: b.id ? "SERVICE_UPDATED" : "SERVICE_ADDED", entityType: "ServiceDirectoryEntry", entityId: entry.id, after: { name, serviceType: b.serviceType, contacts: contacts.length } });
    return NextResponse.json({ service: entry, singlePointOfFailure: contacts.length === 0 });
  });
}
