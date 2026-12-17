import type { JSX } from "react";
import { useRef, useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { Checkbox } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import type { OnboardingProfile } from "../api";
import { AppButton, Banner, InputField, SectionCard } from "../components";
import { AccountDeletionCard } from "../AccountDeletionCard";
import { AnalyticsConsentBanner } from "../AnalyticsConsentBanner";
import { useAppStyles } from "../theme-context";
import { LegalHelpContent, type LegalHelpTab } from "./LegalHelpScreen";

export function MemberOnboardingScreen({ busy, error, accessToken, onSubmit, onCancel }: {
  busy: boolean;
  accessToken: string;
  error: string | null;
  onSubmit: (profile: OnboardingProfile) => Promise<void>;
  onCancel: () => boolean;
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
    if (firstName.trim().length < 2) {
      setFieldError("Enter at least two characters for your first name.");
    } else if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username.trim())) {
      setFieldError("Use 3–40 letters, numbers, dots, underscores or hyphens for your username.");
    } else if (!accepted) {
      setFieldError("Accept the Terms and Privacy Policy to finish your profile.");
    } else {
      setFieldError(null);
      void onSubmit({ firstName: firstName.trim(), lastName: lastName.trim() || undefined, username: username.trim() });
    }
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.authContainer} keyboardShouldPersistTaps="handled">
        <SectionCard title="Set up your member profile" subtitle="Choose the name and username other members will see.">
          {fieldError || error ? <Banner tone="error" message={fieldError ?? error ?? ""} /> : null}
          <InputField label="First name" value={firstName} onChangeText={setFirstName} maxLength={80} autoComplete="given-name" />
          <InputField label="Last name (optional)" value={lastName} onChangeText={setLastName} maxLength={80} autoComplete="family-name" />
          <InputField label="Public username" value={username} onChangeText={setUsername} maxLength={40} autoCapitalize="none" autoComplete="username" />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <AppButton label="Read Terms" variant="ghost" onPress={() => setLegalTab("terms")} />
            <AppButton label="Read Privacy Policy" variant="ghost" onPress={() => setLegalTab("privacy")} />
          </View>
          <Checkbox.Item label="I accept the Terms and Privacy Policy." status={accepted ? "checked" : "unchecked"}
            position="leading" onPress={() => setAccepted(!accepted)} style={{ minHeight: 44, paddingHorizontal: 0 }} />
          <AppButton label={busy ? "Saving profile…" : "Finish profile"} onPress={submit} disabled={busy} />
          <AppButton label="Sign out" variant="ghost" onPress={onCancel} disabled={busy} />
        </SectionCard>
        <AccountDeletionCard accessToken={accessToken} onSignOut={onCancel} />
        <AnalyticsConsentBanner inline />
        <Modal visible={legalTab !== null} animationType="slide" onRequestClose={() => setLegalTab(null)}>
          <SafeAreaView style={styles.safeArea}>
            <ScrollView ref={legalScroll} contentContainerStyle={styles.authContainer}>
              <AppButton label="Close" variant="ghost" onPress={() => setLegalTab(null)} />
              {legalTab ? <LegalHelpContent initialTab={legalTab} compact onScrollTo={(y) => legalScroll.current?.scrollTo({ y, animated: false })} /> : null}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      </ScrollView>
    </SafeAreaView>
  );
}
