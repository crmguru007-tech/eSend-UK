import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { homeForRole } from "@/lib/nav";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { Breaches, RetentionReview, Sars } from "./ui";
import { Complaints, ExportApprovals, RecordsAndRetention } from "./governance-ui";
import { BreakGlassPanel } from "@/components/admin/AccessGovernance";

export default async function DpoPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "DPO" && user.role !== "HEADTEACHER") {
    return <AccessDenied homeHref={homeForRole(user.role)} message="This page is for the data protection officer." />;
  }
  return (
    <div className="rise-in mx-auto max-w-4xl space-y-8">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Data protection</p>
        <h1 className="font-display text-2xl font-semibold">Requests and incidents</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">Dates shown are planning dates. Check them against your own policy and current ICO guidance.</p>
      </div>
      <Sars />
      <Breaches />
      <Complaints />
      <BreakGlassPanel canDecide />
      <ExportApprovals isHead={user.role === "HEADTEACHER"} />
      <RetentionReview isHead={user.role === "HEADTEACHER"} />
      <RecordsAndRetention />
    </div>
  );
}
