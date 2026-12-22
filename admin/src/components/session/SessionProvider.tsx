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
import { formatUiError } from "@illamhelp/shared-types";

import {
  AuthSessionResponse,
  AuthenticatedUser,
  ApiRequestError,
  authMe,
  staffAccessDenied,
  staffExpiry
} from "@/lib/api";

import { currentSession, discardSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";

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
  applyAuthSession: (request: () => Promise<AuthSessionResponse>, signal?: AbortSignal) => Promise<boolean>;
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
  const loginAttempt = useRef(0);
  const suspended = useRef(false);

  const invalidatePending = useCallback(() => {
    check.current++;
    loginAttempt.current++;
  }, []);

  const clearView = useCallback((checking: boolean, message: string | null = null, loginId: string | null = null) => {
    check.current++;
    setView({ ...checkingAccess, loginId, loading: checking, error: message });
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
      if (active && (active.loginId !== initial?.loginId || active.accessToken !== expected)) return clearView(false);
      if (active) {
        if (!(requestError instanceof ApiRequestError) || ![400,401,403].includes(requestError.statusCode)) {
          return clearView(false, "Try again in a moment or sign out of this tab.", active.loginId);
        }
        endSession();
      }
      const fallback = "Couldn’t verify staff access. Sign in again.";
      clearView(false, requestError instanceof ApiRequestError && requestError.code === "STAFF_ACCESS_UNAVAILABLE"
        ? formatUiError(requestError, fallback) : fallback);
    }
  }, [clearView]);

  useEffect(() => {
    // The initial render is already gated. Ignore an unmounted provider's check.
    let mounted = true;
    queueMicrotask(() => { if (mounted) void refreshUser(); });
    return () => {
      mounted = false;
      invalidatePending();
    };
  }, [invalidatePending, refreshUser]);

  const applyAuthSession = useCallback(
    async (request: () => Promise<AuthSessionResponse>, signal?: AbortSignal): Promise<boolean> => {
      const attempt = ++loginAttempt.current;
      const initial = readSession()?.loginId;
      const isCurrent = () => !signal?.aborted && attempt === loginAttempt.current && initial === readSession()?.loginId;
      let session: AuthSessionResponse;
      try {
        session = await request();
      } catch (error) {
        if (!isCurrent()) return false;
        throw error;
      }
      if (!isCurrent()) {
        discardSession(session);
        return false;
      }
      try {
        const accepted = saveSession(session);
        clearView(true, null, accepted.loginId);
      } catch (error) {
        clearView(false);
        throw error;
      }
      await refreshUser();
      return !signal?.aborted && attempt === loginAttempt.current;
    },
    [clearView, refreshUser]
  );

  const signOut = useCallback(() => {
    const active = readSession();
    if (active && active.loginId !== view.loginId) return;
    loginAttempt.current++;
    clearView(false);
    endSession();
  }, [clearView, view.loginId]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    // Child effects can start requests as soon as a login or rotation commits.
    // Keep their handlers subscribed while the token-dependent timer changes.
    const unsubscribe = staffExpiry.subscribe(() => readSession()?.accessToken ?? null, () => {
      clearView(false, "Your session expired. Sign in again.");
      endSession();
    }, () => readSession()?.loginId ?? null);
    const unsubscribeDenial = staffAccessDenied.subscribe(() => readSession()?.accessToken ?? null, () => {
      // Unmount evidence immediately and invalidate reads started before this
      // denial. A retry checks identity without replaying the staff action.
      const active = readSession();
      if (active && !suspended.current) {
        clearView(false, "Access was denied. Check your staff access before continuing.", active.loginId);
      }
    }, () => readSession()?.loginId ?? null);
    return () => {
      unsubscribe();
      unsubscribeDenial();
    };
  }, [clearView]);

  useEffect(() => {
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
      loginAttempt.current++;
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
