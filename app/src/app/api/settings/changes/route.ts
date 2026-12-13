import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireRecentAuth, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { notify } from "@/lib/notify";
import { getSettings, legalErrors, saveSettings, type Settings } from "@/lib/settings";

/**
 * S3: proposals to change a school's timescales. The school's head and the council's staff see them; a council
 * admin for the school's area, who did not propose it, approves or rejects with a note; the proposer can withdraw.
 */
async function schoolsFor(user: { role: string; organisationId: string | null }) {
  if (!user.organisationId) return [];
  if (user.role === "LA_ADMIN" || user.role === "LA_USER") return (await prisma.organisation.findMany({ where: { laId: user.organisationId } })).map((o) => o.id);
  if (user.role === "HEADTEACHER") return [user.organisationId];
  return [];
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const schools = await schoolsFor(user);
    if (!schools.length) throw new AuthzError("FORBIDDEN", 403);
    const rows = (await prisma.settingChange.findMany({ where: { tenantId: { in: schools } } })).sort((a, b) => +b.proposedAt - +a.proposedAt).slice(0, 50);
    const names = new Map((await prisma.organisation.findMany({ where: { id: { in: schools } } })).map((o) => [o.id, o.name]));
    return NextResponse.json({
      changes: rows.map((r) => ({ ...r, school: names.get(r.tenantId) ?? "", canDecide: user.role === "LA_ADMIN" && r.status === "PROPOSED" && r.proposedById !== user.id, canWithdraw: r.status === "PROPOSED" && r.proposedById === user.id })),
    });
  });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const row = await prisma.settingChange.findUnique({ where: { id: String(b.id || "") } });
    if (!row || !(await schoolsFor(user)).includes(row.tenantId)) throw new AuthzError("NOT_FOUND", 404);
    if (row.status !== "PROPOSED") throw new AuthzError("ALREADY_DECIDED", 409);
    const note = cleanText(b.note, 1000);
    if (b.action === "withdraw") {
      if (row.proposedById !== user.id) throw new AuthzError("FORBIDDEN", 403);
      await prisma.settingChange.update({ where: { id: row.id }, data: { status: "WITHDRAWN", decidedById: user.id, decidedAt: new Date(), decisionNote: note } });
      await writeAudit({ tenantId: row.tenantId, actorId: user.id, actorRole: user.role, action: "TIMESCALE_CHANGE_WITHDRAWN", entityType: "SettingChange", entityId: row.id });
      return NextResponse.json({ ok: true });
    }
    if (b.action !== "approve" && b.action !== "reject") throw new AuthzError("INVALID_ACTION", 400);
    if (user.role !== "LA_ADMIN") throw new AuthzError("FORBIDDEN", 403);
    // Four eyes: whoever proposed it cannot sign it off.
    if (row.proposedById === user.id) throw new AuthzError("OWN_PROPOSAL", 403);
    requireRecentAuth(user);
    if (!note) throw new AuthzError("NOTE_REQUIRED", 400);
    const values = row.valuesJson as Partial<Settings>;
    if (b.action === "approve") {
      // Checked again in case the legal limits changed since it was proposed.
      const legal = legalErrors(values);
      if (legal.length) return NextResponse.json({ error: "INVALID_SETTINGS", errors: legal }, { status: 400 });
      const { before, after } = await saveSettings(row.tenantId, values, user.id);
      await writeAudit({ tenantId: row.tenantId, actorId: user.id, actorRole: user.role, action: "SETTINGS_CHANGED", entityType: "SchoolSetting", entityId: row.tenantId, before, after: { ...(after as object), signedOff: row.id } });
    }
    await prisma.settingChange.update({ where: { id: row.id }, data: { status: b.action === "approve" ? "APPROVED" : "REJECTED", decidedById: user.id, decidedAt: new Date(), decisionNote: note } });
    await writeAudit({ tenantId: row.tenantId, actorId: user.id, actorRole: user.role, action: b.action === "approve" ? "TIMESCALE_CHANGE_APPROVED" : "TIMESCALE_CHANGE_REJECTED", entityType: "SettingChange", entityId: row.id, after: { note } });
    await notify([row.proposedById], "approval", b.action === "approve" ? "Your timescale change was signed off and is now in effect" : "Your timescale change was not signed off", "/app/settings");
    return NextResponse.json({ ok: true, values: b.action === "approve" ? await getSettings(row.tenantId) : undefined });
  });
}
