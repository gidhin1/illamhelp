import { identity } from "@illamhelp/shared-types/messages/identity";
import { readIdentity } from "@illamhelp/shared-types/messages/identityRecovery";
import { nativeIdentity } from "@illamhelp/shared-types/messages/nativeIdentity";
import { nativeIdentityRecovery, readNativeIdentity } from "@illamhelp/shared-types/messages/nativeIdentityRecovery";
import { signInFailure, verificationProblem } from "@illamhelp/shared-types/sign-in";
import { registration } from "@illamhelp/shared-types/messages/registration";
import { readRegistration, registrationRecovery } from "@illamhelp/shared-types/messages/registrationRecovery";
import { registrationFailure, registrationProblem } from "@illamhelp/shared-types/registration";
import {
  browserCommandStorage, confirmedMember, CURRENT_LEGAL_VERSIONS, isSessionValue,
  memberCommands, validDirectGrant, type CommandStorage
} from "@illamhelp/shared-types";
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
  register,
  sendMemberVerification
} from "./src/api";
import { identifyAnalyticsUser, resetAnalytics, trackEvent } from "./src/analytics";
import { AppThemeProvider, useAppTheme, useThemePreference } from "./src/theme-context";
import { AuthMode } from "./src/components";
import { AuthScreen, LoginFormState, RegisterFormState, SignInRecovery } from "./src/screens/AuthScreen";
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

class MemberConfirmationError extends Error {}

function signInCopyAvailable(): boolean {
  return !!readIdentity(identity) && !!readNativeIdentity(nativeIdentity);
}

function verificationNotice(error: unknown) {
  return error instanceof ApiRequestError ? verificationProblem(error.status, error.code) : null;
}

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
  { failed: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    console.error("MOBILE_RENDER_FAILED");
  }

  render(): React.ReactNode {
    if (this.state.failed) {
      return (
        <SafeAreaView style={{ flex: 1, backgroundColor: "#0F0F14" }}>
          <StatusBar style="light" />
          <View style={{ flex: 1, justifyContent: "center", padding: 24, gap: 12 }}>
            <Text style={{ color: "#FFFFFF", fontSize: 28, fontWeight: "700" }}>
              {nativeIdentityRecovery.appTitle}
            </Text>
            <Text style={{ color: "#B8B4C7", fontSize: 15 }}>{nativeIdentityRecovery.appDetails}</Text>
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
  const [checkEmail, setCheckEmail] = useState(false);
  const [instructionsBlocked, setInstructionsBlocked] = useState(false);
  const instructionsInvalidated = useRef(false);
  // A response started before a wording failure cannot activate a login, even
  // when the original text returns before the response does.
  const canConfirmSignIn = useCallback(() => !instructionsInvalidated.current && signInCopyAvailable(), []);
  const [loginForm, updateLoginForm] = useState<LoginFormState>(initialLoginForm);
  const activeLogin = useRef(initialLoginForm);
  const setLoginForm = useCallback((next: LoginFormState) => {
    activeLogin.current = next;
    updateLoginForm(next);
  }, []);
  const [registerForm, updateRegisterForm] = useState<RegisterFormState>(initialRegisterForm);
  // A handler retained across a tab switch or a failed attempt cannot reuse an earlier acceptance.
  const activeDraft = useRef(initialRegisterForm);
  const setRegisterForm = useCallback((next: RegisterFormState) => {
    activeDraft.current = next;
    updateRegisterForm(next);
    setAuthError(null);
  }, []);

  // A second tap can arrive before the disabled button has rendered.
  const beginAuth = useCallback(() => {
    if (authInFlight.current) return false;
    authInFlight.current = true;
    setAuthBusy(true);
    setAuthError(null);
    setCheckEmail(false);
    return true;
  }, []);
  const endAuth = useCallback(() => {
    authInFlight.current = false;
    setAuthBusy(false);
  }, []);
  const clearAuthForms = useCallback(() => {
    setCheckEmail(false);
    setLoginForm({ ...initialLoginForm });
    setRegisterForm({ ...initialRegisterForm });
    setAuthMode("login");
  }, [setLoginForm, setRegisterForm]);

  // Hidden and restored forms must not share a password, consent or submit callback.
  const blockSignIn = useCallback(() => {
    instructionsInvalidated.current = true;
    clearAuthForms();
    setInstructionsBlocked(true);
  }, [clearAuthForms]);
  const unavailable = !session && !hostedSetup && !signInCopyAvailable();
  useEffect(() => {
    if (unavailable && !instructionsBlocked) blockSignIn();
  }, [unavailable, instructionsBlocked, blockSignIn]);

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
    let user: AuthenticatedUser;
    if (source === "hosted") {
      if (!credentials.userId) throw new MemberConfirmationError();
      user = mapSessionUser(credentials);
    } else {
      try {
        if (!validDirectGrant(credentials) || !canConfirmSignIn()) throw new Error();
        user = await authMe(credentials.accessToken);
        if (!confirmedMember(user, credentials.userId, credentials.publicUserId) || !canConfirmSignIn()) throw new Error();
      } catch (error) {
        if (isSessionValue(credentials?.refreshToken)) void logoutSession(credentials.refreshToken).catch(() => undefined);
        if (verificationNotice(error)) throw error;
        throw new MemberConfirmationError();
      }
    }
    if (source === "hosted") {
      await saveHostedRefresh(credentials.refreshToken);
      // Restore and an already-confirmed profile setup have separate checks.
      // A new hosted sign-in may still lose its instructions during storage.
      if (!setup && authInFlight.current && !canConfirmSignIn()) {
        await saveHostedRefresh();
        throw new MemberConfirmationError();
      }
    } else if (hostedAndroidAuth) {
      // A refused startup exchange may have left another member's grant.
      // Direct sign-in must not restore it on the next launch.
      try {
        await saveHostedRefresh();
      } catch {
        if (credentials.refreshToken) void logoutSession(credentials.refreshToken).catch(() => undefined);
        throw new MemberConfirmationError();
      }
      if (!canConfirmSignIn()) {
        if (credentials.refreshToken) void logoutSession(credentials.refreshToken).catch(() => undefined);
        throw new MemberConfirmationError();
      }
    }
    const binding = setup ? setup.rotate(credentials.refreshToken) : beginLogin(credentials.refreshToken);
    if (!binding) return;
    clearAuthForms();
    memberCommands.bind(user.userId, commandStorage);
    setSession({ credentials, receivedAt, user, source, binding });
    if (setup) setHostedSetup(null);
    identifyAnalyticsUser(user.userId);
  }, [beginLogin, canConfirmSignIn, clearAuthForms]);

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
      (cause) => {
        if (!session.binding.isCurrent()) return;
        signOut();
        setAuthMode("login");
        setAuthError(readIdentity(identity)?.[verificationNotice(cause) ?? "expired"] ?? null);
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
    }).catch(error => {
      if (cancelled) return;
      const notice = verificationNotice(error);
      setAuthError(notice ? readIdentity(identity)?.[notice] ?? null : readNativeIdentity(nativeIdentity)?.restoreError ?? null);
    }).finally(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => { cancelled = true; };
  }, [applySession]);

  const onHosted = useCallback(async (method: HostedMethod): Promise<void> => {
    if (loginForm !== activeLogin.current || registerForm !== activeDraft.current) return;
    if (!canConfirmSignIn()) return blockSignIn();
    if (!beginAuth()) return;
    let tokens: TokenResponse | null = null;
    try {
      tokens = await startHostedAuth(method);
      if (!tokens) return;
      if (!canConfirmSignIn()) throw new MemberConfirmationError();
      const access = tokens.accessToken;
      const status = await memberOnboarding(access).catch(async error => {
        // Resend once per interactive sign-in, never on restore or refresh.
        if (canConfirmSignIn() && verificationNotice(error) === "verifyEmail") {
          await sendMemberVerification(access);
        }
        throw error;
      });
      if (!canConfirmSignIn()) throw new MemberConfirmationError();
      if (hasOnboardingReceipt(status, true)) {
        const credentials = await nativeSession(tokens);
        if (!canConfirmSignIn()) throw new MemberConfirmationError();
        await applySession(credentials, "hosted");
      } else {
        // Incomplete onboarding lives only in this process. A restart must
        // never resume the previous member's login underneath it.
        await saveHostedRefresh();
        if (!canConfirmSignIn()) throw new MemberConfirmationError();
        setHostedSetup({ tokens, status, binding: beginLogin(tokens.refreshToken) });
      }
    } catch (error) {
      void revokeHostedSession(tokens?.refreshToken);
      if (!canConfirmSignIn()) return blockSignIn();
      const notice = verificationNotice(error);
      if (notice || (error instanceof ApiRequestError && error.status === 429)) {
        clearAuthForms();
        setAuthError(identity[notice ?? "rateLimited"]);
        return;
      }
      setAuthError(nativeIdentity.hostedError);
    } finally {
      endAuth();
    }
  }, [applySession, beginAuth, beginLogin, blockSignIn, canConfirmSignIn, clearAuthForms, endAuth, loginForm, registerForm]);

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
      const notice = verificationNotice(error);
      if (notice) {
        signOut();
        setAuthError(readIdentity(identity)?.[notice] ?? null);
      } else if (!(error instanceof ApiRequestError)) {
        setAuthError(copy.saveError);
      } else if (error.status === 401) {
        signOut();
        setAuthError(copy.expired);
      } else if (error.status === 403) {
        setAuthError(copy.accessDenied);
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
    if (authMode !== "login" || loginForm !== activeLogin.current || authInFlight.current) return;
    if (!canConfirmSignIn()) return blockSignIn();
    Keyboard.dismiss();
    setCheckEmail(false);
    if (!loginForm.username.trim()) {
      setAuthError(identity.missingUser);
      return;
    }
    if (!loginForm.password) {
      setAuthError(identity.missingPassword);
      return;
    }
    if (!beginAuth()) return;
    try {
      const session = await login(loginForm);
      await applySession(session);
    } catch (requestError) {
      if (!canConfirmSignIn()) return blockSignIn();
      setLoginForm({ ...loginForm, password: "" });
      setAuthError(requestError instanceof MemberConfirmationError
        ? identity.verificationError : identity[signInFailure(requestError)]);
    } finally {
      endAuth();
    }
  }, [applySession, authMode, beginAuth, blockSignIn, canConfirmSignIn, endAuth, loginForm, setLoginForm]);

  const onRegister = useCallback(async (): Promise<void> => {
    Keyboard.dismiss();
    if (authMode !== "register" || registerForm !== activeDraft.current) return;
    if (!canConfirmSignIn()) return blockSignIn();
    if (!beginAuth()) return;
    const copy = readRegistration(registration);
    try {
      if (!copy) {
        setRegisterForm(initialRegisterForm);
        setAuthError(registrationRecovery.nativeDetails);
        return;
      }
      trackEvent("signup_started", {
        surface: "mobile",
        source: "register_form"
      });
      const problem = registrationProblem(registerForm);
      if (problem) {
        setAuthError(copy[problem]);
        return;
      }
      // Never restore a previous Android account beneath the verification prompt.
      if (hostedAndroidAuth) await saveHostedRefresh();
      if (!canConfirmSignIn()) return blockSignIn();
      if (!readRegistration(registration) || registerForm !== activeDraft.current) {
        setRegisterForm(initialRegisterForm);
        setAuthError(registrationRecovery.nativeDetails);
        return;
      }
      await register({
        username: registerForm.username.trim().toLowerCase(),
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
      if (!canConfirmSignIn()) return blockSignIn();
      clearAuthForms();
      setCheckEmail(true);
    } catch (requestError) {
      if (!canConfirmSignIn()) return blockSignIn();
      const notice = verificationNotice(requestError);
      if (notice) {
        clearAuthForms();
        setAuthError(identity[notice]);
        return;
      }
      const problem = requestError instanceof ApiRequestError
        ? registrationFailure(requestError.status, requestError.code) : "unconfirmed";
      setRegisterForm({ ...registerForm, password: "", legalAccepted: false });
      setAuthError(copy?.[problem] ?? registrationRecovery.nativeDetails);
    } finally {
      endAuth();
    }
  }, [authMode, beginAuth, blockSignIn, canConfirmSignIn, clearAuthForms, endAuth, registerForm, setRegisterForm]);

  if (hostedSetup) {
    return (
      <MemberOnboardingScreen status={hostedSetup.status} accessToken={hostedSetup.tokens.accessToken}
        busy={authBusy} error={authError} onSubmit={onCompleteSetup} onCancel={signOut} />
    );
  }

  if (!session && (instructionsBlocked || unavailable)) {
    return <SignInRecovery busy={authBusy || restoring} onRetry={() => {
      if (!signInCopyAvailable() || authInFlight.current) return;
      instructionsInvalidated.current = false;
      clearAuthForms();
      setInstructionsBlocked(false);
    }} />;
  }

  if (restoring) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.surface, padding: 24 }}>
        <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.ink }}>{identity.checking}</Text>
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
        if (authMode === "register") setRegisterForm({ ...registerForm, password: "", legalAccepted: false });
        else setLoginForm({ ...loginForm, password: "" });
        setAuthError(null);
        setCheckEmail(false);
        setAuthMode(next);
      }}
      loginForm={loginForm}
      setLoginForm={(next) => {
        if (!authInFlight.current) setLoginForm(next);
      }}
      registerForm={registerForm}
      setRegisterForm={(next) => {
        if (!authInFlight.current) setRegisterForm(next);
      }}
      busy={authBusy}
      error={authError}
      checkEmail={checkEmail}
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
