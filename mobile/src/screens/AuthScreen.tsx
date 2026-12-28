import { nativeIdentity } from "@illamhelp/shared-types/messages/nativeIdentity";
import { nativeIdentityRecovery } from "@illamhelp/shared-types/messages/nativeIdentityRecovery";
import { identity } from "@illamhelp/shared-types/messages/identity";
import { nativeWelcome } from "@illamhelp/shared-types/messages/nativeWelcome";
import { registration } from "@illamhelp/shared-types/messages/registration";
import { readRegistration, registrationRecovery } from "@illamhelp/shared-types/messages/registrationRecovery";
import type { JSX } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { PolicyAgreement } from "../PolicyAgreement";
import { House, LockKeyhole } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AnalyticsConsentBanner } from "../AnalyticsConsentBanner";
import { HostedAuthButtons } from "./HostedAuthButtons";
import type { HostedMethod } from "../hosted-auth";
import { LegalHelpContent, type LegalHelpTab } from "./LegalHelpScreen";


import { AppButton, Banner, InputField, SectionCard, AuthMode } from "../components";
import { useAppTheme, useAppStyles } from "../theme-context";

export function SignInRecovery({ busy, onRetry }: { busy: boolean; onRetry: () => void }): JSX.Element {
  const styles = useAppStyles();
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.authContainer}>
        <SectionCard title={nativeIdentityRecovery.title}>
          <Banner tone="error" message={nativeIdentityRecovery.details} testID="auth-error-banner" />
          <AppButton wrapLabel label={nativeIdentityRecovery.retry} disabled={busy} onPress={onRetry}
            testID="auth-retry-instructions" />
        </SectionCard>
        <AnalyticsConsentBanner inline />
      </ScrollView>
    </SafeAreaView>
  );
}

export interface LoginFormState {
  username: string;
  password: string;
}
export interface RegisterFormState {
  firstName: string;
  lastName: string;
  email: string;
  username: string;
  phone: string;
  password: string;
  legalAccepted: boolean;
}

function createLocalStyles(colors: ReturnType<typeof useAppTheme>["colors"]) {
  return StyleSheet.create({
    welcome: {
      gap: 8,
      paddingBottom: 4
    },
    brand: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8
    },
    logoMark: {
      width: 32,
      height: 32,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceAlt
    },
    brandName: {
      flexShrink: 1,
      color: colors.brandText,
      fontSize: 15,
      fontWeight: "700"
    },
    display: {
      color: colors.ink,
      fontSize: 28,
      lineHeight: 34,
      fontWeight: "800",
      letterSpacing: -0.55
    },
    displayAccent: {
      color: colors.brandText
    },
    body: {
      color: colors.muted,
      fontSize: 15,
      lineHeight: 21
    },
    privacy: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      paddingHorizontal: 4
    },
    privacyText: {
      flex: 1,
      color: colors.muted,
      fontSize: 14,
      lineHeight: 20
    },
    legal: {
      color: colors.ink,
      fontSize: 14,
      lineHeight: 20
    },
    legalAgreement: {
      textAlign: "left",
      marginLeft: 8
    },
    legalCheckbox: {
      minHeight: 44,
      paddingHorizontal: 0
    },
    legalLinkRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 4
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.46)",
      justifyContent: "flex-end"
    },
    modalPanel: {
      maxHeight: "88%",
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 18,
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.line
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginBottom: 14
    },
    modalTitle: {
      flexShrink: 1,
      color: colors.ink,
      fontSize: 20,
      fontWeight: "800"
    }
  });
}

export function AuthScreen({
  mode,
  setMode,
  loginForm,
  setLoginForm,
  registerForm,
  setRegisterForm,
  busy,
  error,
  checkEmail,
  onLogin,
  onHosted,
  onRegister
}: {
  mode: AuthMode;
  setMode: (next: AuthMode) => void;
  loginForm: LoginFormState;
  setLoginForm: (next: LoginFormState) => void;
  registerForm: RegisterFormState;
  setRegisterForm: (next: RegisterFormState) => void;
  busy: boolean;
  error: string | null;
  checkEmail: boolean;
  onLogin: () => Promise<void>;
  onHosted?: (method: HostedMethod) => Promise<void>;
  onRegister: () => Promise<void>;
}): JSX.Element {
  const theme = useAppTheme();
  const styles = useAppStyles();
  const localStyles = useMemo(() => createLocalStyles(theme.colors), [theme.colors]);
  const legalScroll = useRef<ScrollView>(null);
  const [legalModalTab, setLegalModalTab] = useState<LegalHelpTab | null>(null);
  const [blocked, setBlocked] = useState(false);
  const copy = mode === "register" && !blocked ? readRegistration(registration) : null;
  const unavailable = mode === "register" && !copy;

  // Never reuse a confirmation after losing the instructions. Reopen from sign-in to review again.
  useEffect(() => {
    if (mode === "login") {
      setBlocked(false);
      setLegalModalTab(null);
    } else if (unavailable) {
      setBlocked(true);
      setLegalModalTab(null);
      if (!busy && (registerForm.legalAccepted || registerForm.password)) {
        setRegisterForm({ ...registerForm, legalAccepted: false, password: "" });
      }
    }
  }, [busy, mode, registerForm, setRegisterForm, unavailable]);

  function submitRegistration(): void {
    if (busy) return;
    if (!readRegistration(registration)) return setBlocked(true);
    void onRegister();
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.authContainer}
        testID="auth-scroll"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        <View style={localStyles.welcome}>
          <View style={localStyles.brand}>
            <View style={localStyles.logoMark} accessible={false} importantForAccessibility="no">
              <House size={17} color={theme.colors.brandText} />
            </View>
            <Text style={localStyles.brandName}>IllamHelp</Text>
          </View>
          <Text style={localStyles.display} accessibilityRole="header">
            {nativeWelcome.home}{"\n"}
            <Text style={localStyles.displayAccent}>{nativeWelcome.work}</Text>
          </Text>
          <Text style={localStyles.body}>{nativeWelcome.description}</Text>
        </View>

        <View style={styles.modeSwitch}>
          <Pressable
            style={[styles.modeButton, mode === "login" ? styles.modeButtonSelected : null]}
            disabled={busy}
            onPress={() => setMode("login")}
            testID="auth-mode-login"
            accessibilityRole="tab"
            accessibilityLabel={identity.signIn}
            accessibilityState={{ disabled: busy, selected: mode === "login" }}
          >
            <Text style={[styles.modeButtonLabel, mode === "login" ? styles.modeButtonLabelSelected : null]}>
              {identity.signIn}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.modeButton, mode === "register" ? styles.modeButtonSelected : null]}
            disabled={busy}
            onPress={() => setMode("register")}
            testID="auth-mode-register"
            accessibilityRole="tab"
            accessibilityLabel={identity.create}
            accessibilityState={{ disabled: busy, selected: mode === "register" }}
          >
            <Text
              style={[
                styles.modeButtonLabel,
                mode === "register" ? styles.modeButtonLabelSelected : null
              ]}
            >
              {identity.create}
            </Text>
          </Pressable>
        </View>

        {mode === "login" && checkEmail && <Banner tone="info" message={identity.verifyEmail} testID="auth-verification-banner" />}
        {mode === "login" && error ? <Banner tone="error" message={error} testID="auth-error-banner" /> : null}

        {mode === "login" ? (
          <SectionCard
            key="login"
            title={identity.signIn}
            subtitle={onHosted ? undefined : nativeIdentity.instructions}
            motion="rise"
          >
            {onHosted ? <HostedAuthButtons busy={busy} password onStart={onHosted} /> : (
              <>
                <InputField
                  wrapLabel
                  label={identity.username}
                  value={loginForm.username}
                  onChangeText={(value) => setLoginForm({ ...loginForm, username: value })}
                  autoComplete="username"
                  textContentType="username"
                  testID="auth-login-username"
                />
                <InputField
                  wrapLabel
                  label={identity.password}
                  value={loginForm.password}
                  onChangeText={(value) => setLoginForm({ ...loginForm, password: value })}
                  secureTextEntry
                  autoComplete="current-password"
                  textContentType="password"
                  testID="auth-login-password"
                />
                <AppButton
                  wrapLabel
                  label={busy ? identity.signingIn : identity.signIn}
                  onPress={() => {
                    void onLogin();
                  }}
                  disabled={busy}
                  testID="auth-login-submit"
                />
              </>
            )}
          </SectionCard>
        ) : !copy ? (
          <SectionCard key="registration-recovery" title={registrationRecovery.title}>
            <Banner tone="error" message={registrationRecovery.nativeDetails} testID="auth-error-banner" />
            <AppButton wrapLabel label={registrationRecovery.signIn} onPress={() => setMode("login")} disabled={busy}
              testID="auth-register-recovery-sign-in" />
          </SectionCard>
        ) : (
          <SectionCard key="register" title={copy.title} subtitle={copy.subtitle} motion="rise">
            {onHosted ? <HostedAuthButtons busy={busy} password={false} onStart={onHosted} /> : null}
            <InputField wrapLabel label={copy.firstName} value={registerForm.firstName} editable={!busy}
              onChangeText={(value) => setRegisterForm({ ...registerForm, firstName: value })}
              autoCapitalize="words" autoComplete="given-name" maxLength={80} testID="auth-register-first-name" />
            <InputField wrapLabel label={copy.lastName} value={registerForm.lastName} editable={!busy}
              onChangeText={(value) => setRegisterForm({ ...registerForm, lastName: value })}
              autoCapitalize="words" autoComplete="family-name" maxLength={80} testID="auth-register-last-name" />
            <InputField wrapLabel label={copy.email} value={registerForm.email} editable={!busy}
              onChangeText={(value) => setRegisterForm({ ...registerForm, email: value })}
              autoComplete="email" textContentType="emailAddress" maxLength={120} testID="auth-register-email" />
            <View style={styles.stackSmall}>
              <InputField wrapLabel label={copy.memberId} value={registerForm.username} editable={!busy}
                onChangeText={(value) => setRegisterForm({ ...registerForm, username: value })}
                autoComplete="username" textContentType="username" testID="auth-register-username" />
              <Text style={styles.cardBodyMuted}>{copy.memberIdHint}</Text>
            </View>
            <InputField wrapLabel label={copy.phone} value={registerForm.phone} editable={!busy}
              onChangeText={(value) => setRegisterForm({ ...registerForm, phone: value })}
              autoComplete="tel" textContentType="telephoneNumber" maxLength={20} testID="auth-register-phone" />
            <View style={styles.stackSmall}>
              <InputField wrapLabel label={copy.password} value={registerForm.password} editable={!busy}
                onChangeText={(value) => setRegisterForm({ ...registerForm, password: value })}
                secureTextEntry autoComplete="new-password" textContentType="newPassword"
                testID="auth-register-password" />
              <Text style={styles.cardBodyMuted}>{copy.passwordHint}</Text>
            </View>
            <View style={localStyles.legalLinkRow}>
              <AppButton wrapLabel label={copy.terms} variant="ghost" disabled={busy} onPress={() => setLegalModalTab("terms")}
                accessibilityLabel={nativeWelcome.openTerms} testID="auth-open-terms" />
              <AppButton wrapLabel label={copy.privacy} variant="ghost" disabled={busy} onPress={() => setLegalModalTab("privacy")}
                accessibilityLabel={nativeWelcome.openPrivacy} testID="auth-open-privacy-policy" />
              <AppButton wrapLabel label={copy.faq} variant="ghost" disabled={busy} onPress={() => setLegalModalTab("faq")}
                accessibilityLabel={nativeWelcome.openFaq} testID="auth-open-faq" />
            </View>
            <PolicyAgreement mode="android" label={copy.accept} status={registerForm.legalAccepted ? "checked" : "unchecked"}
              onPress={() => setRegisterForm({ ...registerForm, legalAccepted: !registerForm.legalAccepted })}
              disabled={busy} accessibilityLabel={copy.accept} testID="auth-register-legal-acceptance"
              position="leading" style={localStyles.legalCheckbox}
              labelStyle={[localStyles.legal, localStyles.legalAgreement]} />
            {error ? <Banner tone="error" message={error} testID="auth-error-banner" /> : null}
            <AppButton wrapLabel label={busy ? copy.creating : copy.title} onPress={submitRegistration}
              disabled={busy} testID="auth-register-submit" />
            {error === copy.conflict || error === copy.unconfirmed ? (
              <AppButton wrapLabel label={copy.signInInstead} variant="ghost" onPress={() => setMode("login")}
                disabled={busy} testID="auth-register-sign-in" />
            ) : null}
          </SectionCard>
        )}

        <View style={localStyles.privacy}>
          <LockKeyhole size={16} color={theme.colors.brandText} accessible={false} importantForAccessibility="no" />
          <Text style={localStyles.privacyText}>
            {nativeWelcome.privacy}
          </Text>
        </View>
        <AnalyticsConsentBanner inline />
        <Modal
          visible={!!copy && legalModalTab !== null}
          transparent
          animationType="slide"
          onRequestClose={() => setLegalModalTab(null)}
        >
          <SafeAreaView style={localStyles.modalBackdrop}>
            <View style={localStyles.modalPanel}>
              <View style={localStyles.modalHeader}>
                <Text style={localStyles.modalTitle}>{nativeWelcome.registrationHelp}</Text>
                <AppButton wrapLabel label={nativeWelcome.close} variant="ghost" onPress={() => setLegalModalTab(null)}
                  testID="auth-register-help-close" />
              </View>
              <ScrollView ref={legalScroll} contentContainerStyle={{ paddingBottom: 24 }}
                keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
                {legalModalTab ? <LegalHelpContent key={legalModalTab} initialTab={legalModalTab} compact
                  onScrollTo={(y) => legalScroll.current?.scrollTo({ y, animated: false })} /> : null}
              </ScrollView>
            </View>
          </SafeAreaView>
        </Modal>
      </ScrollView>
    </SafeAreaView>
  );
}
