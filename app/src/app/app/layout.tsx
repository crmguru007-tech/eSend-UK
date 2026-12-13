import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { SessionProvider } from "@/components/session/SessionProvider";
import { DraftKeeper } from "@/components/session/DraftKeeper";
import { getSessionUser } from "@/lib/auth";

/** Authenticated app shell — wraps /app/* ; loads user for SessionProvider keepalive. */
export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <SessionProvider initialUser={user}>
      <DraftKeeper />
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}
