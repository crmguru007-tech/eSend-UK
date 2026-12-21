import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { AREA_ROLES, homeForRole } from "@/lib/nav";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { AreaWork } from "./ui";

/** U5, U6 and U11: designated officers' area view, naming them, and acting for a colleague. */
export default async function AreaPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!AREA_ROLES.includes(user.role)) return <AccessDenied homeHref={homeForRole(user.role)} message="This page is for council, health and care staff." />;
  return (
    <div className="rise-in mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Area and cover</p>
        <h1 className="font-display text-2xl font-semibold">Oversight and acting for colleagues</h1>
      </div>
      <AreaWork />
    </div>
  );
}
