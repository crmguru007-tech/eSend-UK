"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { Badge, Button, cn } from "@/components/ui/primitives";
import { navForRole } from "@/lib/nav";

/** Unread alert count; checks again every two minutes. */
function AlertBell() {
  const [unread, setUnread] = useState(0);
  const pathname = usePathname();
  useEffect(() => {
    let live = true;
    const check = () =>
      fetch("/api/notifications", { headers: { "x-esend-background": "1" } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => live && d && setUnread(d.unread))
        .catch(() => undefined);
    void check();
    const t = setInterval(check, 120_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [pathname]);
  return (
    <Link href="/app/alerts" className="relative inline-flex h-10 items-center rounded-xl border border-[var(--line)] bg-white px-3 text-sm" aria-label={`Alerts, ${unread} unread`}>
      Alerts
      {unread > 0 && <span className="ml-2 rounded-full bg-[var(--accent)] px-2 text-xs font-semibold text-white">{unread}</span>}
    </Link>
  );
}

function roleLabel(role: string) {
  return role.replaceAll("_", " ");
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, logout, loading } = useSession();
  const [open, setOpen] = useState(false);
  const nav = navForRole(user?.role, { sltSendLead: user?.sltSendLead === true });

  const workspaceLabel =
    user?.role === "PARENT" || user?.role === "PUPIL"
      ? "Family portal"
      : user?.role === "SYSTEM_ADMIN"
        ? "Platform administration"
        : user?.role?.startsWith("LA_")
          ? "Local authority workspace"
          : "School workspace";

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-[260px] border-r border-[var(--line)] bg-[var(--sidebar)] text-[var(--sidebar-ink)] transition-transform lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex h-full flex-col px-4 py-5">
          <Link
            href={nav[0]?.href || "/app"}
            className="group mb-8 flex items-center gap-3 px-2"
            onClick={() => setOpen(false)}
          >
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-[var(--accent)] font-display text-lg font-bold text-white shadow-lg shadow-teal-900/20">
              e
            </span>
            <span>
              <span className="block font-display text-lg font-semibold tracking-tight text-white">eSEND</span>
              <span className="block text-xs text-white/55">Live EHCP delivery</span>
            </span>
          </Link>

          <nav className="flex flex-1 flex-col gap-1" aria-label="Primary">
            {nav.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "rounded-xl px-3 py-2.5 text-sm font-medium transition",
                    active
                      ? "bg-white/12 text-white shadow-inner"
                      : "text-white/65 hover:bg-white/8 hover:text-white"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
            {!nav.length && !loading && (
              <p className="px-3 text-xs text-white/50">No modules for this role.</p>
            )}
          </nav>

          <div className="mt-auto rounded-2xl border border-white/10 bg-white/5 p-3">
            {loading && !user ? (
              <p className="text-xs text-white/50">Restoring session…</p>
            ) : user ? (
              <>
                <p className="truncate text-sm font-medium text-white">{user.name}</p>
                <p className="mt-0.5 truncate text-xs text-white/50">{user.email}</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <Badge tone="info">{roleLabel(user.role)}</Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="!text-white/70 hover:!bg-white/10 hover:!text-white"
                    onClick={() => void logout()}
                  >
                    Sign out
                  </Button>
                </div>
              </>
            ) : (
              <Link href="/login" className="text-sm text-white/80">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </aside>

      {open && (
        <button
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-slate-950/40 backdrop-blur-[2px] lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface)]/85 px-4 py-3 backdrop-blur-md lg:px-8">
          <button
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--line)] bg-white text-[var(--ink)] lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            <span className="sr-only">Menu</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-[var(--ink)]">{workspaceLabel}</p>
            <p className="truncate text-xs text-[var(--ink-muted)]">
              Plan stays authoritative · school delivery never overwrites EHCP
            </p>
          </div>
          {user && user.role !== "SYSTEM_ADMIN" && <AlertBell />}
          <div className="hidden items-center gap-2 sm:flex">
            <span className="session-pulse h-2 w-2 rounded-full bg-emerald-500" title="Session active" />
            <span className="text-xs text-[var(--ink-muted)]">Session live</span>
          </div>
        </header>
        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
