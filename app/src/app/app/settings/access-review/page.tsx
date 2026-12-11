import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { homeForRole } from "@/lib/nav";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { AccessReview, BreakGlassPanel } from "@/components/admin/AccessGovernance";

export default async function AccessReviewPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "HEADTEACHER" && user.role !== "LA_ADMIN") {
    return <AccessDenied homeHref={homeForRole(user.role)} message="The access review is for the headteacher or the council's SEN manager." />;
  }
  return (
    <div className="rise-in mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Access</p>
        <h1 className="font-display text-2xl font-semibold">Quarterly access review</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Confirm or remove each person&apos;s access every quarter. Access not confirmed within four weeks of falling due ends automatically.
        </p>
      </div>
      <AccessReview />
      {user.role === "LA_ADMIN" && <BreakGlassPanel canOpen />}
    </div>
  );
}
