"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from "react";

import {
  AuthSessionResponse,
  AuthenticatedUser,
  ApiRequestError,
  authMe
} from "@/lib/api";

import { currentSession, endSession, readSession, saveSession } from "./session-storage";

interface SessionContextValue {
  accessToken: string | null;
  user: AuthenticatedUser | null;
  loading: boolean;
  error: string | null;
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
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshUser = useCallback(async (): Promise<void> => {
    let expected = readSession()?.accessToken;
    try {
      const session = await currentSession();
      if (!session) {
        if (readSession()?.accessToken !== expected) return;
        setAccessToken(null);
        setUser(null);
        return;
      }
      expected = session.accessToken;
      const me = await authMe(session.accessToken);
      if (readSession()?.accessToken !== session.accessToken) return;
      setAccessToken(session.accessToken);
      setUser(me);
      setError(null);
    } catch (requestError) {
      if (readSession()?.accessToken !== expected) return;
      if (requestError instanceof ApiRequestError && [400,401,403].includes(requestError.statusCode)) endSession();
      setAccessToken(null);
      setUser(null);
      setError("Couldn’t verify staff access. Sign in again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const applyAuthSession = useCallback(
    async (session: AuthSessionResponse): Promise<void> => {
      saveSession(session);
      setAccessToken(session.accessToken);
      setLoading(true);
      await refreshUser();
    },
    [refreshUser]
  );

  const signOut = useCallback(() => {
    endSession();
    setAccessToken(null);
    setUser(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const onAuthExpired = (event: Event) => {
      if ((event as CustomEvent).detail !== readSession()?.accessToken) return;
      endSession();
      setAccessToken(null);
      setUser(null);
      setError("Your session expired. Sign in again.");
    };
    const expires = readSession()?.expires;
    const timer = expires && accessToken
      ? setTimeout(() => void refreshUser(), Math.max(1000, expires - Date.now() - 29_000)) : undefined;
    window.addEventListener("illamhelp:auth-expired", onAuthExpired);
    window.addEventListener("focus", refreshUser);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("illamhelp:auth-expired", onAuthExpired);
      window.removeEventListener("focus", refreshUser);
    };
  }, [accessToken, refreshUser]);

  const value = useMemo<SessionContextValue>(
    () => ({
      accessToken,
      user,
      loading,
      error,
      hasAdminAccess: checkAdminAccess(user),
      applyAuthSession,
      refreshUser,
      signOut
    }),
    [accessToken, user, loading, error, applyAuthSession, refreshUser, signOut]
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
