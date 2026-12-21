import { NextResponse } from "next/server";
import { getSessionUser, hasRecentAuth } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { breakGlassForReview, decideSupportAccess, openSafeguardingAccess, requestSupportAccess, reviewBreakGlass } from "@/lib/governance";

/** Q12: emergency and support access, and their review. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const rows = await breakGlassForReview(user);
    return NextResponse.json({ grants: rows.sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime()) });
  });
}

/**
 * { action: "open", upn, dateOfBirth, reason, hours? } (LA admin) | { action: "requestSupport", pupilId, reason } (support)
 * | { action: "decide", id, approve } (school) | { action: "review", id, note }
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!hasRecentAuth(user)) return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const reason = cleanText(b.reason, 1000) ?? "";
    if (b.action === "open") return NextResponse.json(await openSafeguardingAccess(user, String(b.upn || ""), String(b.dateOfBirth || ""), reason, Number(b.hours) || undefined));
    if (b.action === "requestSupport") return NextResponse.json({ grant: await requestSupportAccess(user, String(b.pupilId || ""), reason) });
    if (b.action === "decide") return NextResponse.json({ grant: await decideSupportAccess(user, String(b.id || ""), b.approve === true) });
    if (b.action === "review") return NextResponse.json({ grant: await reviewBreakGlass(user, String(b.id || ""), cleanText(b.note, 2000) ?? "") });
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
