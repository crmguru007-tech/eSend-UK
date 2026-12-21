import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { accessReviewList, recordAccessReview } from "@/lib/governance";

/** Q9: the quarterly access review for headteachers (school access) and LA admins (their officers' links). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => NextResponse.json({ items: await accessReviewList(user) }));
}

/** { items: [{ kind, id, keep }] } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (!Array.isArray(b.items) || !b.items.length) throw new AuthzError("ITEMS_REQUIRED", 400);
    const items = b.items.map((i: Record<string, unknown>) => ({ kind: i.kind === "caseLink" ? ("caseLink" as const) : ("assignment" as const), id: String(i.id || ""), keep: i.keep !== false }));
    return NextResponse.json(await recordAccessReview(user, items));
  });
}
