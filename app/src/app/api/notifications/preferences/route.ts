import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ALERT_KINDS, DEFAULT_PREFERENCES, type AlertKind } from "@/lib/notify";
import { isParentPool } from "@/lib/rbac";

const EMAIL_LABEL = "Also email me (the email holds only a link)";
/** S1: staff options. Families have no digest, so they get each email as before. */
const STAFF_LABELS = {
  digest: "Send me a weekly digest of what is waiting for me (numbers only)",
  emailEach: "Email me each non-urgent alert as it happens, not only in the digest",
};

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const pref = await prisma.notificationPreference.findUnique({ where: { userId: user.id } });
  const staff = !isParentPool(user.role);
  return NextResponse.json({
    preferences: { ...DEFAULT_PREFERENCES, email: true, ...(staff ? { digest: true, emailEach: false } : {}), ...((pref?.json as object) ?? {}) },
    labels: { ...ALERT_KINDS, email: EMAIL_LABEL, ...(staff ? STAFF_LABELS : {}) },
    note: staff ? "Safeguarding alerts, decisions and statutory dates are always sent straight away." : null,
  });
}

/** Turn alert kinds on or off (L2). Only known kinds with true/false are kept. */
export async function PUT(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const json: Record<string, boolean> = { ...DEFAULT_PREFERENCES };
  for (const k of Object.keys(ALERT_KINDS) as AlertKind[]) if (typeof body?.[k] === "boolean") json[k] = body[k];
  json.email = body?.email !== false;
  if (!isParentPool(user.role)) {
    json.digest = body?.digest !== false;
    json.emailEach = body?.emailEach === true;
  }
  const pref = await prisma.notificationPreference.upsert({
    where: { userId: user.id },
    create: { userId: user.id, json },
    update: { json },
  });
  return NextResponse.json({ preferences: pref.json });
}
