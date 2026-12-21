import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { FRONT_DOOR_SETTING, frontDoorEmail } from "@/lib/safeguarding";
import { LADO_SETTING, VIRTUAL_SCHOOL_SETTING } from "@/lib/safeguarding-extra";

/** R1: the LA admin sets the children's services front door (or MASH) email that safeguarding concerns are copied to. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "LA_ADMIN" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const other = await prisma.orgSetting.findMany({ where: { organisationId: user.organisationId, key: { in: [LADO_SETTING, VIRTUAL_SCHOOL_SETTING] } } });
  return NextResponse.json({ email: await frontDoorEmail(user.organisationId), lado: other.find((o) => o.key === LADO_SETTING)?.value ?? null, virtualSchool: other.find((o) => o.key === VIRTUAL_SCHOOL_SETTING)?.value ?? null });
}

export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "LA_ADMIN" || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  // R4 and R6: the LADO and Virtual School Head contacts.
  if (b.kind === "lado" || b.kind === "virtualSchool") {
    const k = b.kind === "lado" ? LADO_SETTING : VIRTUAL_SCHOOL_SETTING;
    const v = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
    const where = { organisationId_key: { organisationId: user.organisationId, key: k } };
    if (v) await prisma.orgSetting.upsert({ where, create: { organisationId: user.organisationId, key: k, value: v, updatedById: user.id }, update: { value: v, updatedById: user.id } });
    else await prisma.orgSetting.deleteMany({ where: { organisationId: user.organisationId, key: k } });
    await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: b.kind === "lado" ? "LADO_CONTACT_SET" : "VIRTUAL_SCHOOL_CONTACT_SET", entityType: "Organisation", entityId: user.organisationId, after: { set: Boolean(v) } });
    return NextResponse.json({ email: v || null });
  }
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
  const key = { organisationId_key: { organisationId: user.organisationId, key: FRONT_DOOR_SETTING } };
  if (email) {
    await prisma.orgSetting.upsert({ where: key, create: { organisationId: user.organisationId, key: FRONT_DOOR_SETTING, value: email, updatedById: user.id }, update: { value: email, updatedById: user.id } });
  } else {
    await prisma.orgSetting.deleteMany({ where: { organisationId: user.organisationId, key: FRONT_DOOR_SETTING } });
  }
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "SAFEGUARDING_FRONT_DOOR_SET", entityType: "Organisation", entityId: user.organisationId, after: { set: Boolean(email) } });
  return NextResponse.json({ email: email || null });
}
