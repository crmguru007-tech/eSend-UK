import { viewerFor } from "@/lib/sensitivity-server";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { canApprove } from "@/lib/rbac";
import { homeForRole } from "@/lib/nav";
import { approvalQueue } from "@/lib/approvals";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { EmptyState } from "@/components/ui/primitives";
import { ApprovalQueue } from "./ui";

export default async function ApprovalsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!canApprove(user.role)) {
    return <AccessDenied homeHref={homeForRole(user.role)} message="Only the SENCo and headteacher approve records." />;
  }
  // Own school only; a user with no school sees nothing (never every tenant's queue).
  const items = await approvalQueue(user.organisationId ?? "__none__", await viewerFor(user));
  return (
    <div className="rise-in mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Quality</p>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Approval queue</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Family, pupil, outside-professional and flagged entries come first. Notes by teaching assistants and teachers are seen only by
          their author and the SENCo, even once approved; the SENCo can amend them here.
        </p>
      </div>
      {items.length ? (
        <ApprovalQueue items={items.map((i) => ({ ...i, createdAt: i.createdAt.toISOString() }))} />
      ) : (
        <EmptyState title="Nothing awaiting approval" body="Records sent for approval will appear here." />
      )}
    </div>
  );
}
