import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, PROFESSIONAL_ROLES, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { addProviderNote, providerNotes, shareProviderNote } from "@/lib/multi-agency";

/** U10: an outside professional's private notes on a child. ?pupilId= */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    if (!PROFESSIONAL_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "read");
    return NextResponse.json({ notes: await providerNotes(user, pupil.id) });
  });
}

/** { pupilId, body } | { shareId } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.shareId) return NextResponse.json({ observation: await shareProviderNote(user, String(b.shareId)) });
    const pupil = await requirePupilAccess(user, String(b.pupilId || ""), "record");
    return NextResponse.json({ note: await addProviderNote(user, pupil, cleanText(b.body, 5000) ?? "") });
  });
}
