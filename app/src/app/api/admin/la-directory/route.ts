import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";

/**
 * T12: the LA directory. Anyone signed in can read it (it holds only public contact routes). Platform
 * administrators keep it up to date until Q29 decides who maintains it; each entry carries a verified date
 * and an owner.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const entries = await prisma.laDirectoryEntry.findMany({});
  return NextResponse.json({ entries: entries.sort((a, b) => a.name.localeCompare(b.name)) });
}

const CHANNELS = ["PORTAL", "SECURE_EMAIL", "POST", "API"];
const url = (v: unknown) => {
  const t = cleanText(v, 500);
  if (!t) return null;
  if (!/^https:\/\/[^\s]+$/.test(t)) throw new AuthzError("INVALID_URL", 400);
  return t;
};
const list = (v: unknown, re: RegExp) => (Array.isArray(v) ? v.map((x) => String(x).trim().toUpperCase()).filter((x) => re.test(x)).slice(0, 400) : []);

/** Create or update: { id?, name, intakeChannel, ... }. */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SYSTEM_ADMIN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const name = cleanText(b.name, 200);
    if (!name) throw new AuthzError("NAME_REQUIRED", 400);
    if (!CHANNELS.includes(b.intakeChannel)) throw new AuthzError("INVALID_CHANNEL", 400);
    const email = cleanText(b.intakeEmail, 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthzError("INVALID_EMAIL", 400);
    if (b.organisationId) {
      const org = await prisma.organisation.findUnique({ where: { id: String(b.organisationId) } });
      if (!org || org.type !== "LA") throw new AuthzError("INVALID_ORGANISATION", 400);
    }
    const data = {
      name,
      organisationId: b.organisationId ? String(b.organisationId) : null,
      intakeChannel: b.intakeChannel,
      intakeEmail: email,
      portalUrl: url(b.portalUrl),
      postalAddress: cleanText(b.postalAddress, 500),
      ownFormRequired: b.ownFormRequired === true,
      ownFormUrl: url(b.ownFormUrl),
      expectedEvidenceJson: list(b.expectedEvidence, /^[A-Z0-9]{1,40}$/i).map((x) => x.toLowerCase()) as unknown as Prisma.InputJsonValue,
      oapUrl: url(b.oapUrl),
      sendiassName: cleanText(b.sendiassName, 200),
      sendiassPhone: cleanText(b.sendiassPhone, 50),
      sendiassUrl: url(b.sendiassUrl),
      localOfferUrl: url(b.localOfferUrl),
      frontDoorContact: cleanText(b.frontDoorContact, 300),
      postcodesJson: list(b.postcodes, /^[A-Z]{1,2}\d[A-Z\d]?$/) as unknown as Prisma.InputJsonValue,
      verifiedAt: b.verified === true ? new Date() : undefined,
      ownerName: cleanText(b.ownerName, 200),
    };
    const entry = b.id
      ? await prisma.laDirectoryEntry.update({ where: { id: String(b.id) }, data })
      : await prisma.laDirectoryEntry.create({ data: { ...data, verifiedAt: data.verifiedAt ?? null } });
    await writeAudit({ tenantId: null, actorId: user.id, actorRole: user.role, action: b.id ? "LA_DIRECTORY_UPDATED" : "LA_DIRECTORY_ADDED", entityType: "LaDirectoryEntry", entityId: entry.id, after: { name, verified: b.verified === true } });
    return NextResponse.json({ entry });
  });
}
