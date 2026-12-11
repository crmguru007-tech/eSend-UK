import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { withAuthz } from "@/lib/authz";
import { confirmSaferRecruitment } from "@/lib/safeguarding-extra";

/** R8: the headteacher confirms safer-recruitment checks for a member of staff. { userId, confirmed, regulatedActivity? } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    return NextResponse.json({ staff: await confirmSaferRecruitment(user, String(b.userId || ""), b.confirmed !== false, typeof b.regulatedActivity === "boolean" ? b.regulatedActivity : undefined) });
  });
}
