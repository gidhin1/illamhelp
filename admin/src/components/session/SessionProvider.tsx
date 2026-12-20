"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import { flushSync } from "react-dom";

import {
  AuthSessionResponse,
  AuthenticatedUser,
  ApiRequestError,
  authMe,
  staffExpiry
} from "@/lib/api";

import { currentSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";

interface SessionView {
  loginId: string | null;
  accessToken: string | null;
  user: AuthenticatedUser | null;
  loading: boolean;
  error: string | null;
}

const checkingAccess: SessionView = {
  loginId: null, accessToken: null, user: null, loading: true, error: null
};

interface SessionContextValue extends SessionView {
  hasAdminAccess: boolean;
  applyAuthSession: (session: AuthSessionResponse) => Promise<void>;
  refreshUser: () => Promise<void>;
  signOut: () => void;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

function checkAdminAccess(user: AuthenticatedUser | null): boolean {
  if (!user) {
    return false;
  }
  return user.roles.includes("admin") || user.roles.includes("support");
}

export function SessionProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [view, setView] = useState(checkingAccess);
  const check = useRef(0);
  const suspended = useRef(false);

  const clearView = useCallback((checking: boolean, message: string | null = null) => {
    check.current++;
    setView({ ...checkingAccess, loading: checking, error: message });
  }, []);

  const refreshUser = useCallback(async (): Promise<void> => {
    if (suspended.current) return;
    const initial = readSession();
    const request = ++check.current;
    let expected = initial?.accessToken;
    try {
      const session = await currentSession();
      if (request !== check.current) return;
      if (!session || session.loginId !== initial?.loginId) return clearView(false);
      expected = session.accessToken;
      const me = await authMe(session.accessToken);
      if (request !== check.current) return;
      const active = readSession();
      if (active?.loginId !== initial.loginId || active.accessToken !== expected) return clearView(false);
      setView({ loginId: session.loginId, accessToken: expected, user: me, error: null, loading: false });
    } catch (requestError) {
      if (request !== check.current) return;
      const active = readSession();
      if (!active || active.loginId !== initial?.loginId || active.accessToken !== expected) return clearView(false);
      if (requestError instanceof ApiRequestError && [400,401,403].includes(requestError.statusCode)) endSession();
      clearView(false, "Couldn’t verify staff access. Sign in again.");
    }
  }, [clearView]);

  useEffect(() => {
    // The initial render is already gated. Ignore an unmounted provider's check.
    let mounted = true;
    queueMicrotask(() => { if (mounted) void refreshUser(); });
    return () => { mounted = false; };
  }, [refreshUser]);

  const applyAuthSession = useCallback(
    async (session: AuthSessionResponse): Promise<void> => {
      saveSession(session);
      clearView(true);
      await refreshUser();
    },
    [clearView, refreshUser]
  );

  const signOut = useCallback(() => {
    clearView(false);
    endSession();
  }, [clearView]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const unsubscribe = staffExpiry.subscribe(() => readSession()?.accessToken ?? null, () => {
      clearView(false, "Your session expired. Sign in again.");
      endSession();
    });
    const expires = readSession()?.expires;
    const recheck = () => {
      if (readSession()?.loginId !== view.loginId) clearView(true);
      void refreshUser();
    };
    const timer = expires && view.accessToken
      ? setTimeout(recheck, Math.max(1000, expires - Date.now() - 29_000)) : undefined;
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      suspended.current = true;
      // Remove evidence and pending decisions before the browser snapshots the page.
      flushSync(() => clearView(true));
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      suspended.current = false;
      void refreshUser();
    };
    const onStorage = (event: StorageEvent) => {
      // A separate staff tab has an independent session. Ignore localStorage signals.
      if (event.storageArea === sessionStorage && (event.key === STAFF_SESSION_KEY || event.key === null)) {
        recheck();
      }
    };
    window.addEventListener("focus", recheck);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("focus", recheck);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [view.accessToken, view.loginId, clearView, refreshUser]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ...view,
      hasAdminAccess: checkAdminAccess(view.user),
      applyAuthSession,
      refreshUser,
      signOut
    }),
    [view, applyAuthSession, refreshUser, signOut]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useSession must be used within SessionProvider");
  }
  return context;
}
