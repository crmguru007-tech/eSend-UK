import { NextResponse } from "next/server";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { SETTINGS, getSettings, isTimescale, saveSettings, validateSettings, type Settings } from "@/lib/settings";
import { cleanText } from "@/lib/input";
import { notify } from "@/lib/notify";
import { writeAudit } from "@/lib/audit";

/**
 * E8: the headteacher owns their school's settings; an LA manager (LA_ADMIN) can set them for schools in
 * their area. Others may read their own school's values. ?tenantId= for the LA.
 */
async function target(user: SessionUser, tenantId: string | null, write: boolean) {
  if (user.role === "LA_ADMIN" || user.role === "LA_USER") {
    const school = tenantId ? await prisma.organisation.findUnique({ where: { id: tenantId } }) : null;
    if (!school || school.laId !== user.organisationId) throw new AuthzError("FORBIDDEN", 403);
    if (write && user.role !== "LA_ADMIN") throw new AuthzError("FORBIDDEN", 403);
    return school.id;
  }
  if (!user.organisationId || (tenantId && tenantId !== user.organisationId)) throw new AuthzError("FORBIDDEN", 403);
  if (write && user.role !== "HEADTEACHER") throw new AuthzError("FORBIDDEN", 403);
  if (user.role === "PARENT" || user.role === "PUPIL" || user.role === "SYSTEM_ADMIN") throw new AuthzError("FORBIDDEN", 403);
  return user.organisationId;
}

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const tenantId = await target(user, new URL(req.url).searchParams.get("tenantId"), false);
    return NextResponse.json({ tenantId, values: await getSettings(tenantId), spec: SETTINGS });
  });
}

/**
 * Saves the settings. Report and cost settings take effect at once. Timescales (S3) become a proposal that a
 * council admin who did not propose it must sign off; send `reason` with them.
 */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const tenantId = await target(user, new URL(req.url).searchParams.get("tenantId"), true);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const reason = cleanText(body?.reason, 1000);
    const input = { ...(body ?? {}) };
    delete input.reason;
    const { values, errors } = validateSettings(input);
    if (errors.length) return NextResponse.json({ error: "INVALID_SETTINGS", errors }, { status: 400 });
    const current = await getSettings(tenantId);
    const now: Partial<Settings> = {};
    const proposed: Partial<Settings> = {};
    for (const [k, v] of Object.entries(values) as [keyof Settings, number][]) {
      if (current[k] === v) continue;
      if (isTimescale(k)) proposed[k] = v;
      else now[k] = v;
    }
    if (Object.keys(proposed).length && !reason) return NextResponse.json({ error: "REASON_REQUIRED", errors: ["Say why the timescales should change: a council admin signs it off before it takes effect."] }, { status: 400 });
    let after = current as unknown;
    if (Object.keys(now).length) {
      const saved = await saveSettings(tenantId, now, user.id);
      after = saved.after;
      await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "SETTINGS_CHANGED", entityType: "SchoolSetting", entityId: tenantId, before: saved.before, after: saved.after });
    }
    let proposal = null;
    if (Object.keys(proposed).length) {
      const before = Object.fromEntries(Object.keys(proposed).map((k) => [k, current[k as keyof Settings]]));
      proposal = await prisma.settingChange.create({ data: { tenantId, valuesJson: proposed, beforeJson: before, reason: reason as string, proposedById: user.id, proposedAt: new Date(), status: "PROPOSED" } });
      await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "TIMESCALE_CHANGE_PROPOSED", entityType: "SettingChange", entityId: proposal.id, before, after: proposed });
      const school = await prisma.organisation.findUnique({ where: { id: tenantId } });
      const admins = school?.laId ? await prisma.user.findMany({ where: { organisationId: school.laId, role: "LA_ADMIN", accessRevokedAt: null } }) : [];
      await notify(admins.map((a) => a.id).filter((id) => id !== user.id), "approval", "A school's timescales are waiting for your sign-off", "/app/settings");
    }
    return NextResponse.json({ values: after, proposal });
  });
}
