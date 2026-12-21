import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { OVERSIGHT_AREAS, oversightOfficers, oversightView, reassignAdvice, setOversight, signOffAdvice, type OversightArea } from "@/lib/multi-agency";

/** U5 and U6: the designated officer's area view; for the LA admin, who the officers are. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const me = await prisma.user.findUnique({ where: { id: user.id } });
    const view = me?.oversightArea ? await oversightView(user) : null;
    const officers = user.role === "LA_ADMIN" ? await oversightOfficers(user) : null;
    const advisers = view ? await prisma.user.findMany({ where: { role: view.area === "HEALTH" ? "HEALTH_PROFESSIONAL" : "SOCIAL_WORKER", accessRevokedAt: null }, select: { id: true, name: true } }) : [];
    return NextResponse.json({ view, officers, areas: OVERSIGHT_AREAS, advisers });
  });
}

/** { action: "reassign", adviceId, toUserId, reason } | { action: "signoff", adviceId } | { action: "officer", userId, area|null } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.action === "reassign") await reassignAdvice(user, String(b.adviceId || ""), String(b.toUserId || ""), cleanText(b.reason, 500) ?? "");
    else if (b.action === "signoff") await signOffAdvice(user, String(b.adviceId || ""));
    else if (b.action === "officer") await setOversight(user, String(b.userId || ""), b.area ? (String(b.area) as OversightArea) : null);
    else throw new AuthzError("INVALID_ACTION", 400);
    return NextResponse.json({ ok: true });
  });
}
