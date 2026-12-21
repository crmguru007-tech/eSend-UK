import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { CALENDAR_ROLES, homeForRole } from "@/lib/nav";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { CalendarExceptions } from "./ui";

export default async function CalendarPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!CALENDAR_ROLES.includes(user.role) || !user.organisationId) {
    return <AccessDenied homeHref={homeForRole(user.role)} message="Only school admin, SENCo, Headteacher and the council admin manage calendars." />;
  }
  return (
    <div className="rise-in mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">School calendar</p>
        <h1 className="font-display text-2xl font-semibold">INSET days, trips and closures</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Sessions on these days are marked cancelled, not missed, so they do not count as gaps.
        </p>
      </div>
      <CalendarExceptions />
    </div>
  );
}
