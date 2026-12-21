import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireRecentAuth, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { MIS_PROVIDERS, MIS_PROVIDER_SETTING, MIS_REF_SETTING, misConfig, syncSchool } from "@/lib/mis";

/** W2: the school's MIS link. SENCo, head and school admin see it and run it; the head sets it up. */
const RUN_ROLES = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"];

async function school(userOrg: string | null) {
  if (!userOrg) throw new AuthzError("FORBIDDEN", 403);
  const org = await prisma.organisation.findUnique({ where: { id: userOrg } });
  if (!org || org.type !== "SCHOOL") throw new AuthzError("FORBIDDEN", 403);
  return org.id;
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    if (!RUN_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const id = await school(user.organisationId);
    const runs = await prisma.misSyncRun.findMany({ where: { tenantId: id }, orderBy: { startedAt: "desc" }, take: 5 });
    return NextResponse.json({ config: await misConfig(id), providers: MIS_PROVIDERS, runs, canConfigure: user.role === "HEADTEACHER" });
  });
}

export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    if (!RUN_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const id = await school(user.organisationId);
    const out = await syncSchool(id, { id: user.id, role: user.role });
    return NextResponse.json(out, { status: out.status === "OK" ? 200 : 502 });
  });
}

export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    if (user.role !== "HEADTEACHER") throw new AuthzError("FORBIDDEN", 403);
    requireRecentAuth(user);
    const id = await school(user.organisationId);
    const b = await req.json().catch(() => ({}));
    const provider = b.provider === null || b.provider === "" ? null : String(b.provider);
    if (provider && !(MIS_PROVIDERS as readonly string[]).includes(provider)) throw new AuthzError("INVALID_PROVIDER", 400);
    const ref = cleanText(b.ref, 100);
    if (provider && !ref) throw new AuthzError("REF_REQUIRED", 400);
    const before = await misConfig(id);
    for (const [key, value] of [[MIS_PROVIDER_SETTING, provider], [MIS_REF_SETTING, provider ? ref : null]] as const) {
      if (value) {
        await prisma.orgSetting.upsert({
          where: { organisationId_key: { organisationId: id, key } },
          create: { organisationId: id, key, value, updatedById: user.id },
          update: { value, updatedById: user.id },
        });
      } else {
        await prisma.orgSetting.deleteMany({ where: { organisationId: id, key } });
      }
    }
    const after = await misConfig(id);
    await writeAudit({ tenantId: id, actorId: user.id, actorRole: user.role, action: "MIS_CONFIGURED", entityType: "Organisation", entityId: id, before, after });
    return NextResponse.json({ config: after });
  });
}
