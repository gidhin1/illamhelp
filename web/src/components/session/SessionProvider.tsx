"use client";

import { browserCommandStorage, confirmedMember, isSessionValue, memberCommands, validDirectGrant } from "@illamhelp/shared-types";
import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery, readIdentity } from "@illamhelp/shared-types/messages/identityRecovery";
import { verificationProblem } from "@illamhelp/shared-types/sign-in";
import { flushSync } from "react-dom";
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
  ApiRequestError,
  AuthSessionResponse,
  AuthenticatedUser,
  authMe,
  logoutSession
} from "@/lib/api";

import { resetAnalytics } from "@/lib/analytics";
import { renewSession } from "./renew-session";
import { clearHostedMarker, CONFIRMED_LOGIN_HEADER, hostedMarkerFor, hostedSession, hostedSessionMarker } from "@/lib/member-session";
import { subscribeMemberExpiry } from "@/lib/session-expiry";

import {
  SESSION_CHANGE, SESSION_RENEWED, loginSignal,
  announceSessionChange,
  clearAccessToken,
  clearRefreshToken,
  installDirectLogin,
  readAccessToken,
  remainingTokenSeconds,
  sameDirectLogin,
  readRefreshToken
} from "./session-storage";

interface SessionContextValue {
  accessToken: string | null;
  hostedLogin: string | null;
  user: AuthenticatedUser | null;
  loading: boolean;
  error: string | null;
  applyAuthSession: (request: () => Promise<AuthSessionResponse>) => Promise<boolean>;
  refreshUser: () => Promise<void>;
  signOut: () => void;
  finishAccountDeletion: (token: string) => void;
}

type SessionState = SessionContextValue & { cancelLogin: () => void };
const SessionContext = createContext<SessionState | undefined>(undefined);
type SessionError = "verificationError" | "verifyEmail" | "unconfirmed" | "expired" | "localSignOut" | "renewalError";

function browserSession() {
  const token = readAccessToken();
  const marker = hostedSessionMarker();
  return token ?? (marker ? hostedSession(marker) : null);
}

export function SessionProvider({
  children
}: {
  children: ReactNode;
}): JSX.Element {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const hostedLogin = hostedMarkerFor(accessToken);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorKey, setError] = useState<SessionError | null>(null);
  const error = errorKey ? readIdentity(identity)?.[errorKey] ?? identityRecovery.webDetails : null;
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pathname = usePathname();
  const generation = useRef(0);
  const loginAttempt = useRef(0);
  const cancelLogin = useCallback(() => { ++loginAttempt.current; }, []);
  useEffect(() => { if (pathname) leaveListJourney(pathname); }, [pathname]);
  // Visitors may still have a registration draft or a deletion receipt.
  // An onboarding session can also have a cookie before it has a profile.
  const observed = useRef<string | null | undefined>(undefined);
  const active = useRef<{ userId: string; token: string; signal: string | null } | null>(null);
  const [boundary, setBoundary] = useState(0);
  const [suspended, setSuspended] = useState(false);

  const invalidatePending = useCallback(() => {
    ++generation.current;
    cancelLogin();
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = null;
  }, [cancelLogin]);

  // Discard private state before resolving another login, including page-local
  // forms, object URLs and overlays which outlive an ordinary context update.
  const discard = useCallback((preserveReceipt = false) => {
    invalidatePending();
    active.current = null;
    observed.current = null;
    if (!preserveReceipt) setBoundary(value => value + 1);
    resetAnalytics();
    memberCommands.clear();
    clearListReturn();
    setAccessToken(null);
    setUser(null);
    setError(null);
    setLoading(false);
  }, [invalidatePending]);

  // Never replay a grant that may have rotated without returning its
  // replacement. A confirmed pre-exchange outage still permits recovery.
  const rejectDenied = useCallback((cause: unknown, expected: string) => {
    if (!(cause instanceof ApiRequestError) || readAccessToken() !== expected) return false;
    const uncertain = cause.statusCode === 503 && cause.code === "REFRESH_UNCONFIRMED";
    if (!uncertain && ![400, 401, 403].includes(cause.statusCode)) return false;
    clearAccessToken();
    clearRefreshToken();
    announceSessionChange();
    discard();
    setError(verificationProblem(cause.statusCode, cause.code) === "verifyEmail" ? "verifyEmail"
      : uncertain ? "unconfirmed" : "expired");
    return true;
  }, [discard]);

  const scheduleRefresh = useCallback((expiresInSeconds: number, reconcile: () => Promise<void>) => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    const owner = active.current;
    refreshTimerRef.current = setTimeout(async () => {
      const token = readRefreshToken();
      if (!owner || active.current !== owner) return;
      if (browserSession() !== owner.token || loginSignal() !== owner.signal) return void reconcile();
      if (!token) return;
      try {
        const session = await renewSession(token, owner.userId, rejectDenied);
        if (active.current !== owner) return;
        if (!session || readAccessToken() !== session.accessToken) return void reconcile();
        owner.token = session.accessToken;
        setAccessToken(session.accessToken);
        scheduleRefresh(session.expiresIn, reconcile);
      } catch {
        // Temporary outage. Recheck on focus or on the next authorized request.
      }
    }, Math.max((expiresInSeconds - 60) * 1000, 10_000));
  }, [rejectDenied]);

  const activate = useCallback((me: AuthenticatedUser, token: string, reconcile: () => Promise<void>) => {
    observed.current = token;
    active.current = { userId: me.userId, token, signal: loginSignal() };
    memberCommands.bind(me.userId, browserCommandStorage);
    setAccessToken(token);
    setUser(me);
    setError(null);
    setLoading(false);
    if (!hostedMarkerFor(token) && readRefreshToken()) {
      const remaining = remainingTokenSeconds(token);
      if (remaining !== null) scheduleRefresh(remaining, reconcile);
    }
  }, [scheduleRefresh]);

  const refreshUser = useCallback(async function refreshUser(): Promise<void> {
    let token = browserSession();
    const marker = hostedMarkerFor(token);
    const signal = loginSignal();
    const previous = active.current;
    const sameLogin = previous && signal === previous.signal && (previous.token === token || (
      token && !marker && !hostedMarkerFor(previous.token)
        && sameDirectLogin(previous.token, token)
    ));
    if (previous ? !sameLogin : observed.current !== undefined && observed.current !== token) {
      discard();
      setLoading(!!token);
    }
    observed.current = token;
    const check = ++generation.current;
    const current = () => check === generation.current && browserSession() === token && loginSignal() === signal;
    try {
      if (!token) return;
      let me: AuthenticatedUser;
      let expected = sameLogin ? previous.userId : undefined;
      if (marker) {
        const response = await fetch("/api/member/auth/me", {
          cache: "no-store", headers: { [CONFIRMED_LOGIN_HEADER]: marker }
        });
        if (response.status === 403) {
          const body = await response.json().catch(() => null);
          if (current() && verificationProblem(response.status, body?.code) === "verifyEmail") {
            clearHostedMarker(marker);
            discard();
            announceSessionChange();
            setError("verifyEmail");
            void fetch("/api/member/logout", { method: "POST", keepalive: true,
              headers: { [CONFIRMED_LOGIN_HEADER]: marker } }).catch(() => {});
            return;
          }
        }
        if (!response.ok) throw new Error("Session unavailable");
        me = await response.json() as AuthenticatedUser;
      } else {
        try {
          me = await authMe(token);
        } catch (cause) {
          const refresh = readRefreshToken();
          if (!current() || !refresh || !(cause instanceof ApiRequestError) || cause.statusCode !== 401) throw cause;
          const session = await renewSession(refresh, expected, rejectDenied);
          if (!session || check !== generation.current) return;
          token = session.accessToken;
          expected = session.userId;
          if (!current()) return;
          me = await authMe(token);
        }
      }
      if (!current()) return;
      if (!confirmedMember(me, expected)) throw new ApiRequestError("Sign in again.", 401);
      activate(me, token, refreshUser);
    } catch (cause) {
      if (!current()) return;
      if (!marker && token && rejectDenied(cause, token)) return;
      // A hosted login can be valid but awaiting profile setup. Leave its
      // login marker intact for onboarding and account deletion.
      if (active.current) discard();
      if (!marker) setError("verificationError");
    } finally {
      // Another tab can replace the cookies before its storage signal is
      // delivered. Recheck that login instead of stranding the old screen.
      if (check === generation.current) {
        if (current()) setLoading(false);
        else void refreshUser();
      }
    }
  }, [activate, discard, rejectDenied]);

  useEffect(() => {
    void refreshUser();
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGE || event.key === SESSION_RENEWED || event.key === null) void refreshUser();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUser();
    };
    const onFocus = () => {
      if (browserSession() !== (active.current?.token ?? observed.current) || (!active.current && browserSession())) {
        void refreshUser();
      }
    };
    const hide = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      flushSync(() => { discard(); setLoading(true); setSuspended(true); });
    };
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setSuspended(false);
      void refreshUser();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      invalidatePending();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [discard, invalidatePending, refreshUser]);

  const applyAuthSession = useCallback(async (request: () => Promise<AuthSessionResponse>): Promise<boolean> => {
    const attempt = ++loginAttempt.current;
    const initial = browserSession();
    const initialRefresh = readRefreshToken();
    const signal = loginSignal();
    // Session restoration and sign-out do not depend on the login form.
    const canSignIn = () => pathname !== "/auth/login" || !!readIdentity(identity);
    const current = () => attempt === loginAttempt.current && initial === browserSession()
      && initialRefresh === readRefreshToken() && signal === loginSignal() && canSignIn();
    if (!canSignIn()) return false;
    const session = await request();
    const abandon = () => {
      const installed = readAccessToken();
      if (isSessionValue(session?.refreshToken) && session.refreshToken !== readRefreshToken()
          && !(installed && (installed === session.accessToken || sameDirectLogin(installed, session.accessToken)))) {
        void logoutSession(session.refreshToken).catch(() => undefined);
      }
      return false;
    };
    if (!current()) return abandon();
    // Nothing from a new sign-in belongs in shared cookies or commands
    // until the API has confirmed the identity for this exact credential.
    let me: AuthenticatedUser;
    try {
      if (!validDirectGrant(session) || hostedMarkerFor(session.accessToken)) throw new Error();
      me = await authMe(session.accessToken);
      if (!confirmedMember(me, session.userId, session.publicUserId)) throw new Error();
    } catch (cause) {
      if (current() && cause instanceof ApiRequestError && verificationProblem(cause.statusCode, cause.code)) {
        abandon();
        throw cause;
      }
      if (current()) setError("verificationError");
      return abandon();
    }
    if (!current()) return abandon();
    const previousHosted = hostedSessionMarker();
    if (!installDirectLogin(session.accessToken, session.refreshToken ?? null, signal)) {
      if (current()) setError("verificationError");
      else void refreshUser();
      return abandon();
    }
    if (previousHosted) {
      clearHostedMarker(previousHosted);
      void fetch("/api/member/logout", { method: "POST", keepalive: true,
        headers: { [CONFIRMED_LOGIN_HEADER]: previousHosted } }).catch(() => {});
    }
    discard();
    announceSessionChange();
    activate(me, session.accessToken, refreshUser);
    return true;
  }, [activate, discard, pathname, refreshUser]);

  const endLogin = useCallback((expected: string | null, preserveReceipt = false) => {
    if (!expected || browserSession() !== expected) {
      void refreshUser();
      return;
    }
    const marker = hostedMarkerFor(expected);
    const refresh = readRefreshToken();
    if (marker) clearHostedMarker(marker);
    clearAccessToken();
    clearRefreshToken();
    discard(preserveReceipt);
    announceSessionChange();
    const revoke = marker ? fetch("/api/member/logout", {
      method: "POST", keepalive: true, headers: { [CONFIRMED_LOGIN_HEADER]: marker }
    }).then(response => { if (!response.ok && response.status !== 401) throw new Error(); })
      : refresh ? logoutSession(refresh) : null;
    const ended = generation.current;
    void revoke?.catch(() => {
      if (!preserveReceipt && generation.current === ended && !browserSession()) {
        setError("localSignOut");
      }
    });
  }, [discard, refreshUser]);

  const signOut = useCallback(() => {
    // A sibling tab can rotate the credentials while /auth/me is still pending.
    // Only an explicit sign-out can follow that rotation. Delayed callbacks
    // (including a deletion receipt) remain bound to their original token.
    const current = readAccessToken();
    const owner = active.current;
    if (!accessToken) ++loginAttempt.current;
    if (owner && owner.signal !== loginSignal()) return void refreshUser();
    const rotated = accessToken && current && current !== accessToken && owner?.token === accessToken
      && sameDirectLogin(accessToken, current);
    endLogin(rotated ? current : accessToken);
  }, [accessToken, endLogin, refreshUser]);
  const finishAccountDeletion = useCallback((token: string) => endLogin(token, true), [endLogin]);

  useEffect(() => subscribeMemberExpiry(() => {
    const owner = active.current;
    if (!owner) return;
    if (browserSession() !== owner.token || loginSignal() !== owner.signal) return void refreshUser();
    const refresh = readRefreshToken();
    if (refresh && !hostedMarkerFor(owner.token)) {
      void renewSession(refresh, owner.userId, rejectDenied).then(session => {
        if (active.current !== owner) return;
        if (!session || readAccessToken() !== session.accessToken) return void refreshUser();
        owner.token = session.accessToken;
        setAccessToken(session.accessToken);
        scheduleRefresh(session.expiresIn, refreshUser);
      }).catch(cause => {
        if (active.current !== owner || readRefreshToken() !== refresh || browserSession() !== owner.token) return;
        if (rejectDenied(cause, owner.token)) return;
        discard();
        setError("renewalError");
      });
    } else {
      endLogin(owner.token);
      setError("expired");
    }
  }), [discard, endLogin, refreshUser, rejectDenied, scheduleRefresh]);

  const value = useMemo<SessionState>(
    () => ({
      accessToken,
      hostedLogin,
      user,
      loading,
      error,
      applyAuthSession,
      cancelLogin,
      refreshUser,
      signOut,
      finishAccountDeletion
    }),
    [accessToken, hostedLogin, user, loading, error, applyAuthSession, cancelLogin, refreshUser, signOut, finishAccountDeletion]
  );

  return <SessionContext.Provider key={boundary} value={value}>{suspended ? null : children}</SessionContext.Provider>;
}

// Invalidating an unfinished form must not sign out an established account.
export function useLoginCancellation() {
  return useContext(SessionContext)?.cancelLogin;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useSession must be used within SessionProvider");
  }
  return context;
}

