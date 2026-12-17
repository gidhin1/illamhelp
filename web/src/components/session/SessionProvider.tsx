"use client";

import { browserCommandStorage, memberCommands } from "@illamhelp/shared-types";
import { usePathname } from "next/navigation";
import { clearListReturn, leaveListJourney } from "@/lib/list-return";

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

import {
  AuthSessionResponse,
  AuthenticatedUser,
  authMe,
  logoutSession
} from "@/lib/api";

import { resetAnalytics } from "@/lib/analytics";
import { renewSession } from "./renew-session";
import { hostedSessionMarker, WEB_SESSION } from "@/lib/member-session";
import { subscribeMemberExpiry } from "@/lib/session-expiry";

import {
  SESSION_CHANGE,
  announceSessionChange,
  clearAccessToken,
  clearRefreshToken,
  readAccessToken,
  remainingTokenSeconds,
  readRefreshToken,
  writeAccessToken,
  writeRefreshToken
} from "./session-storage";

interface SessionContextValue {
  accessToken: string | null;
  hostedLogin: string | null;
  user: AuthenticatedUser | null;
  loading: boolean;
  error: string | null;
  applyAuthSession: (session: AuthSessionResponse) => Promise<void>;
  refreshUser: () => Promise<void>;
  signOut: () => void;
  finishAccountDeletion: (token: string) => void;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

export function SessionProvider({
  children
}: {
  children: ReactNode;
}): JSX.Element {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [hostedLogin, setHostedLogin] = useState<string | null>(null);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pathname = usePathname();
  useEffect(() => { if (pathname) leaveListJourney(pathname); }, [pathname]);

  const clearSession = useCallback(() => {
    resetAnalytics();
    memberCommands.clear();
    clearListReturn();
    clearAccessToken();
    clearRefreshToken();
    setAccessToken(null);
    setHostedLogin(null);
    setUser(null);
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const scheduleRefresh = useCallback((expiresInSeconds: number) => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
    }
    // Refresh 60 seconds before expiry, minimum 10 seconds
    const refreshMs = Math.max((expiresInSeconds - 60) * 1000, 10_000);
    refreshTimerRef.current = setTimeout(async () => {
      const token = readRefreshToken();
      if (!token) {
        return;
      }
      try {
        const session = await renewSession(token);
        if (!session || readAccessToken() !== session.accessToken) return;
        setAccessToken(session.accessToken);
        scheduleRefresh(session.expiresIn);
      } catch {
        // Silent refresh failed — user will be prompted to re-login on next API call
      }
    }, refreshMs);
  }, []);

  const refreshUser = useCallback(async (): Promise<void> => {
    const token = readAccessToken();
    if (!token) {
      const marker = hostedSessionMarker();
      if (marker) {
        try {
          const response = await fetch("/api/member/auth/me", { cache: "no-store" });
          if (response.ok) {
            const me = await response.json() as AuthenticatedUser;
            if (readAccessToken() || hostedSessionMarker() !== marker) return refreshUser();
            memberCommands.bind(me.userId, browserCommandStorage);
            setUser(me);
            setAccessToken(WEB_SESSION);
            setHostedLogin(marker);
            setError(null);
            setLoading(false);
            return;
          }
        } catch {
          // Visitors can still use signed-out pages when authentication is unavailable.
        }
        if (readAccessToken() || hostedSessionMarker() !== marker) return refreshUser();
      }
      clearSession();
      setError(null);
      setLoading(false);
      return;
    }

    try {
      const me = await authMe(token);
      if (readAccessToken() !== token) return;
      const remaining = remainingTokenSeconds(token);
      if (remaining !== null && readRefreshToken()) scheduleRefresh(remaining);
      setAccessToken(token);
      memberCommands.bind(me.userId, browserCommandStorage);
      setUser(me);
      setError(null);
    } catch {
      if (readAccessToken() !== token) return;
      // Access token expired — attempt refresh
      const refresh = readRefreshToken();
      if (refresh) {
        try {
          const session = await renewSession(refresh);
          if (!session || readAccessToken() !== session.accessToken) return;
          setAccessToken(session.accessToken);
          const me = await authMe(session.accessToken);
          if (readAccessToken() !== session.accessToken) return;
          memberCommands.bind(me.userId, browserCommandStorage);
          setUser(me);
          setError(null);
          scheduleRefresh(session.expiresIn);
          return;
        } catch {
          if (readRefreshToken() !== refresh) return;
          // An active renewal failed.
        }
      }
      clearSession();
      setError("Your session expired. Sign in again.");
    } finally {
      setLoading(false);
    }
  }, [clearSession, scheduleRefresh]);

  useEffect(() => {
    void refreshUser();
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGE) {
        resetAnalytics();
        void refreshUser();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUser();
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshUser]);

  const applyAuthSession = useCallback(
    async (session: AuthSessionResponse): Promise<void> => {
      writeAccessToken(session.accessToken);
      if (session.refreshToken) {
        writeRefreshToken(session.refreshToken);
      }
      setAccessToken(session.accessToken);
      setLoading(true);
      announceSessionChange();
      await refreshUser();
      if (session.expiresIn) {
        scheduleRefresh(session.expiresIn);
      }
    },
    [refreshUser, scheduleRefresh]
  );

  const signOut = useCallback(() => {
    if (accessToken === WEB_SESSION) {
      void fetch("/api/member/logout", { method: "POST" }).then((response) => {
        if (!response.ok) throw new Error();
        clearSession();
        announceSessionChange();
        setError(null);
      }).catch(() => setError("We couldn’t sign you out. Try again."));
      return;
    }
    const refresh = readRefreshToken();
    clearSession();
    setError(null);
    announceSessionChange();
    // Fire-and-forget server-side logout
    if (refresh) {
      void logoutSession(refresh).catch(() => {
        // Best effort — local state is already cleared
      });
    }
  }, [accessToken, clearSession]);

  const finishAccountDeletion = useCallback((token: string) => {
    // The server has already accepted deletion. End local and cross-tab state even if
    // the separate request to expire the hosted session cookie cannot complete.
    const refresh = readRefreshToken();
    clearSession();
    announceSessionChange();
    setError(null);
    if (token === WEB_SESSION) {
      void fetch("/api/member/logout", { method: "POST", keepalive: true }).catch(() => {});
    } else if (refresh) {
      void logoutSession(refresh).catch(() => {});
    }
  }, [clearSession]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const unsubscribe = subscribeMemberExpiry(() => {
      // Attempt silent refresh before signing out
      const refresh = readRefreshToken();
      if (refresh) {
        void renewSession(refresh)
          .then((session) => {
            if (!session || readAccessToken() !== session.accessToken) return;
            setAccessToken(session.accessToken);
            scheduleRefresh(session.expiresIn);
          })
          .catch(() => {
            if (readRefreshToken() !== refresh) return;
            clearSession();
            setError("Your session expired. Sign in again.");
            setLoading(false);
          });
      } else {
        clearSession();
        setError("Your session expired. Sign in again.");
        setLoading(false);
      }
    });
    return () => {
      unsubscribe();
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
    };
  }, [clearSession, scheduleRefresh]);

  const value = useMemo<SessionContextValue>(
    () => ({
      accessToken,
      hostedLogin: accessToken === WEB_SESSION ? hostedLogin : null,
      user,
      loading,
      error,
      applyAuthSession,
      refreshUser,
      signOut,
      finishAccountDeletion
    }),
    [accessToken, hostedLogin, user, loading, error, applyAuthSession, refreshUser, signOut, finishAccountDeletion]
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

