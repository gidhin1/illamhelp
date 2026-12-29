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
import { confirmedMember, isSessionValue, validDirectGrant } from "@illamhelp/shared-types";
import { readStaffCopy, type AccessIssue } from "./staff-copy";

import {
  AuthSessionResponse,
  AuthenticatedUser,
  ApiRequestError,
  authMe,
  getReviewAccess,
  type ReviewAccess,
  staffAccessDenied,
  staffExpiry
} from "@/lib/api";

import { currentSession, discardSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";

interface SessionView {
  loginId: string | null;
  accessToken: string | null;
  user: AuthenticatedUser | null;
  reviewAccess: ReviewAccess | null;
  loading: boolean;
  error: AccessIssue | null;
}

const checkingAccess: SessionView = {
  loginId: null, accessToken: null, user: null, reviewAccess: null, loading: true, error: null
};

interface SessionContextValue extends SessionView {
  hasAdminAccess: boolean;
  verifying: boolean;
  applyAuthSession: (request: () => Promise<AuthSessionResponse>, signal?: AbortSignal) => Promise<boolean>;
  refreshUser: () => Promise<void>;
  signOut: () => void;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

function checkAdminAccess(user: AuthenticatedUser | null): boolean {
  if (!user || !Array.isArray(user.roles)) {
    return false;
  }
  return user.roles.includes("admin") || user.roles.includes("support");
}

export function SessionProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [view, setView] = useState(checkingAccess);
  const [verifying, setVerifying] = useState(false);
  const check = useRef(0);
  const loginAttempt = useRef(0);
  const suspended = useRef(false);

  const invalidatePending = useCallback(() => {
    check.current++;
    loginAttempt.current++;
  }, []);

  const clearView = useCallback((checking: boolean, issue: AccessIssue | null = null, loginId: string | null = null) => {
    check.current++;
    setView({ ...checkingAccess, loginId, loading: checking, error: issue });
  }, []);

  const refreshUser = useCallback(async (): Promise<void> => {
    if (suspended.current) return;
    const initial = readSession();
    const request = ++check.current;
    let expected = initial?.accessToken;
    let checkingIdentity = false;
    try {
      const session = await currentSession();
      if (request !== check.current) return;
      if (!session || session.loginId !== initial?.loginId) return clearView(false);
      expected = session.accessToken;
      checkingIdentity = true;
      const me = await authMe(session.accessToken);
      if (request !== check.current) return;
      const reviewAccess = checkAdminAccess(me) ? await getReviewAccess(session.accessToken) : null;
      if (request !== check.current) return;
      const active = readSession();
      if (active?.loginId !== initial.loginId || active.accessToken !== expected) return clearView(false);
      setView({ loginId: session.loginId, accessToken: expected, user: me, reviewAccess, error: null, loading: false });
    } catch (requestError) {
      if (request !== check.current) return;
      const active = readSession();
      if (active && (active.loginId !== initial?.loginId || active.accessToken !== expected)) return clearView(false);
      if (active) {
        if (!(requestError instanceof ApiRequestError) || ![400,401,403].includes(requestError.statusCode)) {
          return clearView(false, "tryLater", active.loginId);
        }
        endSession();
      }
      if (requestError instanceof ApiRequestError) {
        if (requestError.statusCode === 403 && requestError.code === "STAFF_ACCESS_UNAVAILABLE") {
          return clearView(false, "contactAdmin");
        }
        if (requestError.statusCode === 401) return clearView(false, "expired");
        if (!checkingIdentity && requestError.statusCode === 503 && requestError.code === "REFRESH_UNCONFIRMED") {
          return clearView(false, "unconfirmed");
        }
      }
      clearView(false, checkingIdentity ? "verifyFailed" : "renewalError");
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
      if (suspended.current || signal?.aborted || !readStaffCopy()) return false;
      const attempt = ++loginAttempt.current;
      const initial = readSession()?.loginId;
      const isCurrent = () => !signal?.aborted && attempt === loginAttempt.current &&
        initial === readSession()?.loginId && !!readStaffCopy();
      // Hide an old review and invalidate its outstanding reads. Keep its verified
      // login intact until a replacement has independently passed the access check.
      check.current++;
      setVerifying(true);
      let candidate: AuthSessionResponse | undefined;
      const refuse = (issue: AccessIssue) => {
        setView(previous => ({ ...previous, error: issue }));
        return false;
      };
      try {
        candidate = await request();
        if (!isCurrent()) return false;
        if (!validDirectGrant(candidate) || !Number.isFinite(candidate.expiresIn) || candidate.expiresIn <= 0) {
          return refuse("verifyFailed");
        }
        const receivedAt = Date.now();
        let me: AuthenticatedUser;
        let reviewAccess: ReviewAccess;
        try {
          me = await authMe(candidate.accessToken);
          if (!isCurrent()) return false;
          if (!confirmedMember(me, candidate.userId, candidate.publicUserId)) return refuse("verifyFailed");
          if (!checkAdminAccess(me)) return refuse("contactAdmin");
          reviewAccess = await getReviewAccess(candidate.accessToken);
        } catch (error) {
          if (!isCurrent()) return false;
          return refuse(error instanceof ApiRequestError && error.statusCode === 403 &&
            error.code === "STAFF_ACCESS_UNAVAILABLE" ? "contactAdmin" : "verifyFailed");
        }
        if (!isCurrent()) return false;
        const expiresIn = candidate.expiresIn - (Date.now() - receivedAt) / 1000;
        if (expiresIn <= 0) return refuse("expired");

        // No await between the final ownership check and committing the verified login.
        // saveSession retires the candidate itself if storage rejects the write.
        const verified = { ...candidate, expiresIn };
        candidate = undefined;
        const accepted = saveSession(verified);
        check.current++;
        setView({ loginId: accepted.loginId, accessToken: accepted.accessToken, user: me, reviewAccess, error: null, loading: false });
        return true;
      } catch (error) {
        if (!isCurrent()) return false;
        throw error;
      } finally {
        if (candidate && isSessionValue(candidate.refreshToken)) discardSession(candidate);
        if (attempt === loginAttempt.current) setVerifying(false);
      }
    },
    []
  );

  const signOut = useCallback(() => {
    const active = readSession();
    if (active && active.loginId !== view.loginId) return;
    loginAttempt.current++;
    setVerifying(false);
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
      clearView(false, "expired");
      endSession();
    }, () => readSession()?.loginId ?? null);
    const unsubscribeDenial = staffAccessDenied.subscribe(() => readSession()?.accessToken ?? null, () => {
      // Unmount evidence immediately and invalidate reads started before this
      // denial. A retry checks identity without replaying the staff action.
      const active = readSession();
      if (active && !suspended.current) {
        clearView(false, "denied", active.loginId);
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
      setVerifying(false);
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
      ...(verifying ? { ...checkingAccess, loginId: view.loginId } : view),
      verifying,
      hasAdminAccess: !verifying && !!view.reviewAccess && checkAdminAccess(view.user),
      applyAuthSession,
      refreshUser,
      signOut
    }),
    [view, verifying, applyAuthSession, refreshUser, signOut]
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
