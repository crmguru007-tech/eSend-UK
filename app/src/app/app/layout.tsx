import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { SessionProvider } from "@/components/session/SessionProvider";
import { DraftKeeper } from "@/components/session/DraftKeeper";
import { FirstUseTour } from "@/components/session/FirstUseTour";
import { getSessionUser } from "@/lib/auth";
import { homeForRole } from "@/lib/nav";
import { isParentPool } from "@/lib/rbac";
import { tourFor } from "@/lib/help-guides";

/** Authenticated app shell — wraps /app/* ; loads user for SessionProvider keepalive. */
export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <SessionProvider initialUser={user}>
      <DraftKeeper />
      <AppShell>
        <FirstUseTour userId={user.id} home={homeForRole(user.role)} steps={tourFor(user.role, isParentPool(user.role))} />
        {children}
      </AppShell>
    </SessionProvider>
  );
}
