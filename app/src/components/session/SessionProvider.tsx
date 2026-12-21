"use client";

import { clearAllDrafts } from "@/lib/drafts";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ReauthPrompt } from "./ReauthPrompt";

export type ClientUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  organisationId: string | null;
  identityPool: string;
  mfaEnabled: boolean;
  /** 360 feedback (video 7): the senior leader who manages the SEND department. */
  sltSendLead?: boolean;
};

type SessionContextValue = {
  user: ClientUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

const KEEPALIVE_MS = 1000 * 60 * 2; // every 2 minutes, only after activity

export function SessionProvider({
  children,
  initialUser = null,
}: {
  children: React.ReactNode;
  initialUser?: ClientUser | null;
}) {
  const [user, setUser] = useState<ClientUser | null>(initialUser);
  const [loading, setLoading] = useState(!initialUser);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        setUser(null);
        return;
      }
      const data = await res.json();
      setUser(data.user ?? null);
    } catch {
      /* network blip — keep last known user */
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    clearAllDrafts();
    setUser(null);
    window.location.href = "/login";
  }, []);

  useEffect(() => {
    if (!initialUser) void refresh();
  }, [initialUser, refresh]);

  useEffect(() => {
    if (!user) return;
    // Q11: the server signs a person out after a spell without activity (15 minutes for staff, 30 for
    // families). The keep-alive only runs after real activity, so an idle open tab does not stay signed in.
    let active = false;
    let lastTick = Date.now();
    const tick = () => {
      lastTick = Date.now();
      active = false;
      void fetch("/api/auth/refresh", { method: "POST", credentials: "include" }).then(async (res) => {
        if (res.status === 401) {
          setUser(null);
          window.location.href = "/login?reason=session_expired";
        }
      });
    };
    const onActivity = () => {
      active = true;
      // Coming back after a while: check straight away, so an expired sign-in shows at once.
      if (Date.now() - lastTick > 60_000) tick();
    };
    const id = window.setInterval(() => {
      if (active && document.visibilityState === "visible") tick();
    }, KEEPALIVE_MS);
    const events = ["keydown", "pointerdown", "scroll"] as const;
    for (const e of events) window.addEventListener(e, onActivity, { passive: true });
    return () => {
      window.clearInterval(id);
      for (const e of events) window.removeEventListener(e, onActivity);
    };
  }, [user]);

  const value = useMemo(
    () => ({ user, loading, refresh, logout }),
    [user, loading, refresh, logout]
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
      {user && <ReauthPrompt mfa={user.mfaEnabled} />}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used within SessionProvider");
  return ctx;
}
