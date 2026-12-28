import { onboardingRecovery } from "@illamhelp/shared-types/messages/onboardingRecovery";
import { isMemberId } from "@illamhelp/shared-types/registration";
import type { JSX } from "react";
import { useRef, useState } from "react";
import { Modal, ScrollView, Text, View } from "react-native";
import { PolicyAgreement } from "../PolicyAgreement";
import { SafeAreaView } from "react-native-safe-area-context";
import type { OnboardingProfile, OnboardingStatus } from "../api";
import { AppButton, Banner, InputField, SectionCard } from "../components";
import { AccountDeletionCard } from "../AccountDeletionCard";
import { AnalyticsConsentBanner } from "../AnalyticsConsentBanner";
import { setupCopy } from "../onboarding";
import { useAppStyles } from "../theme-context";
import { LegalHelpContent, type LegalHelpTab } from "./LegalHelpScreen";

interface SetupProps {
  status: OnboardingStatus;
  busy: boolean;
  accessToken: string;
  error: string | null;
  onSubmit: (profile: OnboardingProfile) => Promise<void>;
  onCancel: () => boolean;
}

export function MemberOnboardingScreen(props: SetupProps): JSX.Element {
  const styles = useAppStyles();
  const [blocked, setBlocked] = useState(false);
  const copy = blocked ? null : setupCopy(props.status);
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.authContainer} keyboardShouldPersistTaps="handled">
        {copy ? (
          <SetupForm {...props} copy={copy} block={() => setBlocked(true)} />
        ) : (
          <SectionCard title={onboardingRecovery.title}>
            <Banner tone="error" message={onboardingRecovery.nativeDetails} />
            <AppButton label={onboardingRecovery.signOut} onPress={props.onCancel} testID="setup-sign-out" />
          </SectionCard>
        )}
        <AccountDeletionCard accessToken={props.accessToken} onSignOut={props.onCancel} />
        <AnalyticsConsentBanner inline />
      </ScrollView>
    </SafeAreaView>
  );
}

// Unmount the fields and acceptance together whenever review becomes unavailable.
function SetupForm({ busy, error, status, onSubmit, onCancel, copy, block }: SetupProps & {
  copy: NonNullable<ReturnType<typeof setupCopy>>;
  block: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const legalScroll = useRef<ScrollView>(null);
  const [legalTab, setLegalTab] = useState<LegalHelpTab | null>(null);

  function submit(): void {
    if (busy) return;
    if (!setupCopy(status)) return block();
    if (firstName.trim().length < 2) {
      setFieldError(copy.firstNameError);
    } else if (!isMemberId(username)) {
      setFieldError(copy.usernameError);
    } else if (!accepted) {
      setFieldError(copy.acceptError);
    } else {
      setFieldError(null);
      void onSubmit({ firstName: firstName.trim(), lastName: lastName.trim() || undefined, username: username.trim().toLowerCase() });
    }
  }

  return (
    <SectionCard title={copy.title} subtitle={copy.subtitle}>
      {fieldError || error ? <Banner tone="error" message={fieldError ?? error ?? ""} /> : null}
      <InputField label={copy.firstName} value={firstName} onChangeText={setFirstName} maxLength={80}
        autoComplete="given-name" editable={!busy} testID="setup-first-name" />
      <InputField label={copy.lastName} value={lastName} onChangeText={setLastName} maxLength={80}
        autoComplete="family-name" editable={!busy} testID="setup-last-name" />
      <InputField wrapLabel label={copy.username} value={username} onChangeText={setUsername}
        autoCapitalize="none" autoComplete="username" editable={!busy} testID="setup-username" />
      <Text style={styles.cardBodyMuted}>{copy.usernameHint}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <AppButton label={copy.readTerms} variant="ghost" onPress={() => setLegalTab("terms")} />
        <AppButton label={copy.readPrivacy} variant="ghost" onPress={() => setLegalTab("privacy")} />
      </View>
      <PolicyAgreement mode="android" label={copy.accept} status={accepted ? "checked" : "unchecked"} disabled={busy}
        position="leading" onPress={() => setAccepted(value => !value)}
        labelStyle={{ textAlign: "left" }} style={{ minHeight: 44, paddingHorizontal: 0 }}
        testID="setup-accept" />
      <AppButton label={busy ? copy.saving : copy.finish} onPress={submit} disabled={busy} testID="setup-finish" />
      <AppButton label={onboardingRecovery.signOut} variant="ghost" onPress={onCancel} disabled={busy} testID="setup-sign-out" />
      <Modal visible={legalTab !== null} animationType="slide" onRequestClose={() => setLegalTab(null)}>
        <SafeAreaView style={styles.safeArea}>
          <ScrollView ref={legalScroll} contentContainerStyle={styles.authContainer}>
            <AppButton label={copy.close} variant="ghost" onPress={() => setLegalTab(null)} />
            {legalTab ? <LegalHelpContent initialTab={legalTab} compact onScrollTo={(y) => legalScroll.current?.scrollTo({ y, animated: false })} /> : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SectionCard>
  );
}
