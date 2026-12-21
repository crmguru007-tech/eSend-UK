import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canApprove } from "@/lib/rbac";
import { AuthzError, requireDeliveryRecordAccess, withAuthz } from "@/lib/authz";
import { approvalQueue, decide, type QueueKind } from "@/lib/approvals";
import { reviewDelivery } from "@/lib/delivery";
import { viewerFor } from "@/lib/sensitivity-server";

const KINDS: QueueKind[] = ["delivery", "observation", "comment", "rating", "voice"];
const DECISIONS = ["APPROVE", "RETURN", "REJECT"] as const;

/** The school's approval queue, sensitive and third-party content first (H5). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!canApprove(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return NextResponse.json({ items: await approvalQueue(user.organisationId, await viewerFor(user)) });
}

/** { kind, id, decision: APPROVE|RETURN|REJECT, checked?: boolean } */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!canApprove(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (!KINDS.includes(b.kind) || !DECISIONS.includes(b.decision)) throw new AuthzError("INVALID_REQUEST", 400);
    if (b.kind === "delivery") {
      await requireDeliveryRecordAccess(user, String(b.id || ""), "home");
      // 360 feedback (video 3): staff notes reach the SENCo only, so only the SENCo can approve them.
      const item = (await approvalQueue(user.organisationId!, await viewerFor(user))).find((i) => i.kind === "delivery" && i.id === b.id);
      if (!item) throw new AuthzError("NOT_FOUND", 404);
      if (item.sensitive && b.decision === "APPROVE" && b.checked !== true) throw new AuthzError("SENSITIVE_CHECK_REQUIRED", 400);
      const record = await reviewDelivery({ recordId: item.id, actorId: user.id, actorRole: user.role, decision: b.decision });
      return NextResponse.json({ status: record.approvalStatus });
    }
    return NextResponse.json(await decide(user, b.kind, String(b.id || ""), b.decision, b.checked === true));
  });
}
