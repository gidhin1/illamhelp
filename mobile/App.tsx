import { nativeIdentity } from "@illamhelp/shared-types/messages/nativeIdentity";
import { browserCommandStorage, CURRENT_LEGAL_VERSIONS, memberCommands, type CommandStorage } from "@illamhelp/shared-types";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import type { JSX } from "react";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Keyboard, Linking, Platform, SafeAreaView, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import {
  ApiRequestError,
  authMe,
  AuthenticatedUser,
  AuthSessionResponse,
  completeMemberOnboarding,
  type OnboardingProfile,
  type OnboardingStatus,
  memberOnboarding,
  login,
  logoutSession,
  refreshSession,
  register
} from "./src/api";
import { identifyAnalyticsUser, resetAnalytics, trackEvent } from "./src/analytics";
import { AppThemeProvider, useAppTheme, useThemePreference } from "./src/theme-context";
import { asError } from "./src/utils";
import { AuthMode } from "./src/components";
import { AuthScreen, LoginFormState, RegisterFormState } from "./src/screens/AuthScreen";
import { jobIdFromLink } from "./src/navigation/job-link";
import { AppNavigator } from "./src/navigation/AppNavigator";
import { createSessionRefresh, createSessionTracker, type SessionBinding } from "./src/session-refresh";
import type { TokenResponse } from "expo-auth-session";
import {
  hostedAndroidAuth, nativeSession, createHostedRenewal, restoreHostedSession, revokeHostedSession,
  saveHostedRefresh, startHostedAuth, type HostedMethod
} from "./src/hosted-auth";
import { hasOnboardingReceipt, setupCopy } from "./src/onboarding";
import { MemberOnboardingScreen } from "./src/screens/MemberOnboardingScreen";

const commandStorage: CommandStorage = Platform.OS === "web" ? browserCommandStorage : {
  fingerprint: text => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
  read: SecureStore.getItemAsync,
  write: SecureStore.setItemAsync,
  remove: SecureStore.deleteItemAsync
};

const initialLoginForm: LoginFormState = { username: "", password: "" };
const initialRegisterForm: RegisterFormState = {
  firstName: "",
  lastName: "",
  email: "",
  username: "",
  phone: "",
  password: "",
  legalAccepted: false
};

function mapSessionUser(session: AuthSessionResponse): AuthenticatedUser {
  return {
    userId: session.userId,
    publicUserId: session.publicUserId,
    roles: session.roles,
    userType: session.userType,
    tokenSubject: session.userId
  };
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: unknown): { error: string } {
    return {
      error: error instanceof Error ? error.message : "Unexpected mobile render failure"
    };
  }

  componentDidCatch(error: unknown): void {
    console.error("IllamHelp mobile root render failed", error);
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <SafeAreaView style={{ flex: 1, backgroundColor: "#0F0F14" }}>
          <StatusBar style="light" />
          <View style={{ flex: 1, justifyContent: "center", padding: 24, gap: 12 }}>
            <Text style={{ color: "#FFFFFF", fontSize: 28, fontWeight: "700" }}>
              IllamHelp failed to load
            </Text>
            <Text style={{ color: "#B8B4C7", fontSize: 15 }}>{this.state.error}</Text>
          </View>
        </SafeAreaView>
      );
    }

    return this.props.children;
  }
}

function AppContent(): JSX.Element {
  const { preference, setPreference } = useThemePreference();
  const theme = useAppTheme();
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [session, setSession] = useState<{
    credentials: AuthSessionResponse;
    source: "direct" | "hosted";
    binding: SessionBinding;
    receivedAt: number;
    user: AuthenticatedUser;
  } | null>(null);
  const stopSessionRefresh = useRef<(() => void) | null>(null);
  const [hostedSetup, setHostedSetup] = useState<{ tokens: TokenResponse; status: OnboardingStatus; binding: SessionBinding } | null>(null);
  const [restoring, setRestoring] = useState(Boolean(hostedAndroidAuth));
  const [authBusy, setAuthBusy] = useState(false);
  const authInFlight = useRef(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loginForm, setLoginForm] = useState<LoginFormState>(initialLoginForm);
  const [registerForm, setRegisterForm] = useState<RegisterFormState>(initialRegisterForm);

  // A second tap can arrive before the disabled button has rendered.
  const beginAuth = useCallback(() => {
    if (authInFlight.current) return false;
    authInFlight.current = true;
    setAuthBusy(true);
    setAuthError(null);
    return true;
  }, []);
  const endAuth = useCallback(() => {
    authInFlight.current = false;
    setAuthBusy(false);
  }, []);
  const clearAuthForms = useCallback(() => {
    setLoginForm(initialLoginForm);
    setRegisterForm(initialRegisterForm);
    setAuthMode("login");
  }, []);

  const [focusedJobId, setFocusedJobId] = useState<string | null>(null);
  const acceptInitialLink = useRef(true);
  const focusJob = useCallback((jobId: string | null) => {
    if (session?.binding.isCurrent()) setFocusedJobId(jobId);
  }, [session]);
  useEffect(() => {
    let mounted = true;
    const openLink = (url: string) => {
      const jobId = jobIdFromLink(url);
      if (jobId) setFocusedJobId(jobId);
    };
    const subscription = Linking.addEventListener("url", ({ url }) => {
      acceptInitialLink.current = false;
      openLink(url);
    });
    void Linking.getInitialURL().then((url) => {
      if (mounted && acceptInitialLink.current && url) openLink(url);
    }).catch(() => undefined);
    return () => { mounted = false; subscription.remove(); };
  }, []);

  const [beginLogin] = useState(createSessionTracker);
  const signOut = useCallback((): boolean => {
    const ended = (hostedSetup ?? session)?.binding.end();
    if (!ended) return false;
    resetAnalytics();
    clearAuthForms();
    acceptInitialLink.current = false;
    setFocusedJobId(null);
    memberCommands.clear();
    stopSessionRefresh.current?.();
    if (session?.source === "hosted" || hostedSetup) {
      void saveHostedRefresh().catch(() => undefined);
      void revokeHostedSession(ended.refreshToken);
    } else if (ended.refreshToken) {
      void logoutSession(ended.refreshToken).catch(() => undefined);
    }
    setHostedSetup(null);
    setSession(null);
    setAuthError(null);
    return true;
  }, [clearAuthForms, hostedSetup, session]);

  const onSessionInvalid = useCallback(() => {
    if (session?.binding.isCurrent()) signOut();
  }, [session, signOut]);

  const applySession = useCallback(async (
    credentials: AuthSessionResponse, source: "direct" | "hosted" = "direct", setup?: SessionBinding
  ): Promise<void> => {
    const receivedAt = Date.now();
    const user = source === "hosted" ? mapSessionUser(credentials) : await authMe(credentials.accessToken);
    if (!credentials.userId || user.userId !== credentials.userId) {
      if (source !== "hosted" && credentials.refreshToken) {
        void logoutSession(credentials.refreshToken).catch(() => undefined);
      }
      throw new ApiRequestError("Couldn’t confirm your account. Sign in again.", 401);
    }
    if (source === "hosted") {
      await saveHostedRefresh(credentials.refreshToken);
    } else if (hostedAndroidAuth) {
      // A refused startup exchange may have left another member's grant.
      // Direct registration must not restore it on the next launch.
      try {
        await saveHostedRefresh();
      } catch {
        if (credentials.refreshToken) void logoutSession(credentials.refreshToken).catch(() => undefined);
        throw new Error("Couldn’t clear the previous sign-in. Sign in again.");
      }
    }
    const binding = setup ? setup.rotate(credentials.refreshToken) : beginLogin(credentials.refreshToken);
    if (!binding) return;
    clearAuthForms();
    memberCommands.bind(user.userId, commandStorage);
    setSession({ credentials, receivedAt, user, source, binding });
    if (setup) setHostedSetup(null);
    identifyAnalyticsUser(user.userId);
  }, [beginLogin, clearAuthForms]);

  useEffect(() => {
    if (!session) return;

    const renew = session.source === "hosted" ? createHostedRenewal(session.binding) : async (token: string) => {
      const updated = await refreshSession(token);
      if (updated?.userId === session.user.userId && updated.refreshToken &&
          !session.binding.rememberForLogout(updated.refreshToken) && updated.refreshToken !== token) {
        void logoutSession(updated.refreshToken).catch(() => undefined);
      }
      return updated;
    };
    const refresh = createSessionRefresh(
      session.credentials,
      session.receivedAt,
      renew,
      // Retry only a definite pre-exchange refusal or a safe identity read.
      // A lost response (including REFRESH_UNCONFIRMED) may have rotated.
      (error) => !(error instanceof ApiRequestError &&
        (error.status === 429 || (error.status === 503 && error.code === "SERVICE_BUSY"))),
      (credentials) => {
        const binding = session.binding.rotate(credentials.refreshToken);
        if (!binding) return;
        const receivedAt = Date.now();
        const user = mapSessionUser(credentials);
        if (session.source === "hosted") {
          void saveHostedRefresh(credentials.refreshToken).catch(() => undefined);
        }
        setSession({ credentials, receivedAt, user, source: session.source, binding });
        identifyAnalyticsUser(user.userId);
      },
      () => {
        if (!session.binding.isCurrent()) return;
        signOut();
        setAuthMode("login");
        setAuthError("Your session expired. Sign in again.");
      }
    );
    stopSessionRefresh.current = refresh.stop;
    const subscription = AppState.addEventListener("change", (state) => refresh.setActive(state === "active"));
    refresh.setActive(AppState.currentState === "active" || AppState.currentState == null);
    return () => {
      refresh.stop();
      stopSessionRefresh.current = null;
      subscription.remove();
    };
  }, [session, signOut]);

  useEffect(() => {
    if (!hostedAndroidAuth) return;
    let cancelled = false;
    void restoreHostedSession().then(async (credentials) => {
      if (!cancelled && credentials) await applySession(credentials, "hosted");
    }).catch(() => {
      if (cancelled) return;
      setAuthError("Couldn’t restore your session. Sign in again.");
    }).finally(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => { cancelled = true; };
  }, [applySession]);

  const onHosted = useCallback(async (method: HostedMethod): Promise<void> => {
    if (!beginAuth()) return;
    let tokens: TokenResponse | null = null;
    try {
      tokens = await startHostedAuth(method);
      if (!tokens) return;
      const status = await memberOnboarding(tokens.accessToken);
      if (hasOnboardingReceipt(status, true)) {
        await applySession(await nativeSession(tokens), "hosted");
      } else {
        // Incomplete onboarding lives only in this process. A restart must
        // never resume the previous member's login underneath it.
        await saveHostedRefresh();
        setHostedSetup({ tokens, status, binding: beginLogin(tokens.refreshToken) });
      }
    } catch (error) {
      void revokeHostedSession(tokens?.refreshToken);
      setAuthError(error instanceof ApiRequestError
        ? asError(error, "Couldn’t sign in. Try again.") : "Couldn’t finish sign-in. Try again.");
    } finally {
      endAuth();
    }
  }, [applySession, beginAuth, beginLogin, endAuth]);

  const onCompleteSetup = useCallback(async (profile: OnboardingProfile): Promise<void> => {
    if (!hostedSetup?.binding.isCurrent()) return;
    const copy = setupCopy(hostedSetup.status);
    if (!copy || !beginAuth()) return;
    try {
      const receipt = await completeMemberOnboarding(hostedSetup.tokens.accessToken, profile, hostedSetup.status);
      if (!hostedSetup.binding.isCurrent()) return;
      if (!hasOnboardingReceipt(receipt, true)) {
        setAuthError(copy.checkDetails);
        return;
      }
      const credentials = await nativeSession(hostedSetup.tokens);
      if (!hostedSetup.binding.isCurrent()) return;
      await applySession(credentials, "hosted", hostedSetup.binding);
    } catch (error) {
      if (!hostedSetup.binding.isCurrent()) return;
      if (!(error instanceof ApiRequestError)) {
        setAuthError(copy.saveError);
      } else if (error.status === 401) {
        signOut();
        setAuthError(copy.expired);
      } else if (error.status === 403) {
        setAuthError(error.code === "EMAIL_VERIFICATION_REQUIRED" ? copy.verifyEmail : copy.accessDenied);
      } else if (error.status === 409) {
        setAuthError(copy.usernameTaken);
      } else {
        setAuthError(error.status === 400 ? copy.checkDetails : copy.saveError);
      }
    } finally {
      endAuth();
    }
  }, [applySession, beginAuth, endAuth, hostedSetup, signOut]);

  const onLogin = useCallback(async (): Promise<void> => {
    Keyboard.dismiss();
    if (!loginForm.username.trim()) {
      setAuthError(nativeIdentity.missingUser);
      return;
    }
    if (!loginForm.password) {
      setAuthError(nativeIdentity.missingPassword);
      return;
    }
    if (!beginAuth()) return;
    try {
      const session = await login(loginForm);
      await applySession(session);
    } catch (requestError) {
      setAuthError(asError(requestError, "Couldn’t sign in. Try again."));
    } finally {
      endAuth();
    }
  }, [applySession, beginAuth, endAuth, loginForm]);

  const onRegister = useCallback(async (): Promise<void> => {
    Keyboard.dismiss();
    if (!beginAuth()) return;
    try {
      const normalizedUserId = registerForm.username.trim().toLowerCase();
      trackEvent("signup_started", {
        surface: "mobile",
        source: "register_form"
      });
      if (normalizedUserId.length < 3) {
        throw new Error("Enter a member ID with at least 3 characters.");
      }
      if (!registerForm.legalAccepted) {
        throw new Error("Accept the current Terms and Privacy Policy to create an account.");
      }
      const session = await register({
        username: normalizedUserId,
        email: registerForm.email.trim(),
        password: registerForm.password,
        firstName: registerForm.firstName.trim(),
        lastName: registerForm.lastName.trim() || undefined,
        phone: registerForm.phone.trim() || undefined,
        acceptedTermsVersion: CURRENT_LEGAL_VERSIONS.terms,
        acceptedPrivacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy,
        acceptedLegalAt: new Date().toISOString(),
        acceptanceSource: "mobile"
      });
      await applySession(session);
    } catch (requestError) {
      setAuthError(asError(requestError, "We couldn’t confirm account setup. Try signing in before you register again."));
    } finally {
      endAuth();
    }
  }, [applySession, beginAuth, endAuth, registerForm]);

  if (hostedSetup) {
    return (
      <MemberOnboardingScreen status={hostedSetup.status} accessToken={hostedSetup.tokens.accessToken}
        busy={authBusy} error={authError} onSubmit={onCompleteSetup} onCancel={signOut} />
    );
  }

  if (restoring) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.surface, padding: 24 }}>
        <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.ink }}>Checking sign-in…</Text>
      </SafeAreaView>
    );
  }

  if (session) {
    return (
      <AppNavigator
        key={session.user.userId}
        focusedJobId={focusedJobId}
        setFocusedJobId={focusJob}
        accessToken={session.credentials.accessToken}
        user={session.user}
        signOut={signOut}
        onSessionInvalid={onSessionInvalid}
        themePreference={preference}
        setThemePreference={setPreference}
      />
    );
  }

  return (
    <AuthScreen
      mode={authMode}
      setMode={(next) => {
        if (authInFlight.current || next === authMode) return;
        setAuthError(null);
        setAuthMode(next);
      }}
      loginForm={loginForm}
      setLoginForm={setLoginForm}
      registerForm={registerForm}
      setRegisterForm={setRegisterForm}
      busy={authBusy}
      error={authError}
      onLogin={onLogin}
      onHosted={hostedAndroidAuth ? onHosted : undefined}
      onRegister={onRegister}
    />
  );
}

function ThemedApp(): JSX.Element {
  const theme = useAppTheme();
  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={theme.mode === "dark" ? "light" : "dark"} />
      <AppContent />
    </View>
  );
}

export default function App(): JSX.Element {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <RootErrorBoundary>
        <SafeAreaProvider>
          <AppThemeProvider>
            <ThemedApp />
          </AppThemeProvider>
        </SafeAreaProvider>
      </RootErrorBoundary>
    </GestureHandlerRootView>
  );
}
