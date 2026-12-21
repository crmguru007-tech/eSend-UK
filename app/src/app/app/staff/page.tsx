import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { canManagePupils } from "@/lib/rbac";
import { homeForRole } from "@/lib/nav";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { StaffAdmin, YearRollover } from "./ui";

export default async function StaffPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!canManagePupils(user.role) || !user.organisationId) {
    return <AccessDenied homeHref={homeForRole(user.role)} message="Staff management is for the SENCo, headteacher and school admin." />;
  }
  return (
    <div className="rise-in mx-auto max-w-5xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">School set-up</p>
        <h1 className="font-display text-2xl font-semibold">Staff and professionals</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Invite people, set end dates for temporary staff, arrange cover and hand over a leaver&apos;s work.
        </p>
      </div>
      <StaffAdmin canInviteSenior={user.role === "HEADTEACHER" || user.role === "SCHOOL_ADMIN"} selfId={user.id} canNameDsl={user.role === "HEADTEACHER"} />
      {(user.role === "HEADTEACHER" || user.role === "SCHOOL_ADMIN") && <YearRollover />}
    </div>
  );
}
