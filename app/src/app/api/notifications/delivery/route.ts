import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { CHANNELS, LANGUAGES, type Channel } from "@/lib/comms";

/** S2 and S6: the caller's channel, language and quiet hours. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { notifyChannel: true, language: true, quietFromHour: true, quietToHour: true } });
  return NextResponse.json({ ...row, channels: CHANNELS, languages: LANGUAGES });
}

/** { notifyChannel?, language?, quietFromHour?, quietToHour? } (quiet hours: both whole hours 0 to 23, or both null). */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const data: { notifyChannel?: string; language?: string; quietFromHour?: number | null; quietToHour?: number | null } = {};
  if (b.notifyChannel !== undefined) {
    const c = CHANNELS[b.notifyChannel as Channel];
    if (!c) return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400 });
    if (!c.available) return NextResponse.json({ error: "CHANNEL_NOT_AVAILABLE" }, { status: 400 });
    data.notifyChannel = b.notifyChannel;
  }
  if (b.language !== undefined) {
    if (!(b.language in LANGUAGES)) return NextResponse.json({ error: "INVALID_LANGUAGE" }, { status: 400 });
    data.language = b.language;
  }
  if (b.quietFromHour !== undefined || b.quietToHour !== undefined) {
    const ok = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23;
    if (b.quietFromHour === null && b.quietToHour === null) Object.assign(data, { quietFromHour: null, quietToHour: null });
    else if (ok(b.quietFromHour) && ok(b.quietToHour) && b.quietFromHour !== b.quietToHour) Object.assign(data, { quietFromHour: b.quietFromHour, quietToHour: b.quietToHour });
    else return NextResponse.json({ error: "INVALID_QUIET_HOURS" }, { status: 400 });
  }
  const row = await prisma.user.update({ where: { id: user.id }, data, select: { notifyChannel: true, language: true, quietFromHour: true, quietToHour: true } });
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "CONTACT_PREFERENCES_SET", entityType: "User", entityId: user.id, after: { changed: Object.keys(data) } });
  return NextResponse.json(row);
}
