import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { homeForRole } from "@/lib/nav";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { SettingsForm } from "./ui";
import { AmendPermissions } from "@/components/admin/AmendPermissions";
import { FrontDoorContact } from "@/components/admin/FrontDoorContact";
import { ServiceDirectory } from "@/components/admin/Directories";

export default async function SettingsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "HEADTEACHER" && user.role !== "LA_ADMIN") {
    return <AccessDenied homeHref={homeForRole(user.role)} message="School settings are managed by the headteacher or the local authority manager." />;
  }
  const schools =
    user.role === "LA_ADMIN"
      ? (await prisma.organisation.findMany({ where: { laId: user.organisationId ?? "__none__" }, select: { id: true, name: true } }))
      : [];
  return (
    <div className="rise-in mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Settings</p>
        <h1 className="font-display text-2xl font-semibold">School settings</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Report limits and timescales. Review and concern timescales are working defaults until they are confirmed; they are shown to staff as planning dates, not legal deadlines.
        </p>
      </div>
      <SettingsForm schools={schools} />
      {user.role === "LA_ADMIN" && <AmendPermissions />}
      {user.role === "LA_ADMIN" && <FrontDoorContact />}
      {user.role === "LA_ADMIN" && <ServiceDirectory />}
    </div>
  );
}
