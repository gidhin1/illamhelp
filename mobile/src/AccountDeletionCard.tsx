import { useState, type JSX } from "react";
import { Alert, Text } from "react-native";
import { requestAccountDeletion } from "./api";
import { AppButton, Banner, InputField, SectionCard } from "./components";
import { useAppStyles } from "./theme-context";

export function AccountDeletionCard({ accessToken, onSignOut }: {
  accessToken: string;
  onSignOut: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  const [showDeletion, setShowDeletion] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deletionError, setDeletionError] = useState("");
  const deleteAccount = async (): Promise<void> => {
    setDeleting(true);
    setDeletionError("");
    try {
      await requestAccountDeletion(confirmation, accessToken);
      onSignOut();
      Alert.alert("Account deletion requested", "You’re signed out. Stored files may take longer to clear.");
    } catch (requestError) {
      setDeletionError(requestError instanceof Error ? requestError.message : "Couldn’t submit your request. Try again.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SectionCard title="Delete your account">
      <Text style={styles.cardBodyMuted}>Permanently remove your profile, jobs you posted, uploads, and sign-in. Finish or cancel active bookings first.</Text>
      {showDeletion ? (
        <>
          <InputField label="Type DELETE to confirm" value={confirmation} onChangeText={setConfirmation}
            maxLength={6} autoCapitalize="characters" testID="settings-deletion-confirmation" />
          {deletionError ? <Banner tone="error" message={deletionError} /> : null}
          <AppButton label={deleting ? "Submitting…" : "Permanently delete account"} variant="secondary"
            disabled={confirmation !== "DELETE" || deleting} onPress={() => void deleteAccount()} testID="settings-deletion-submit" />
          <AppButton label="Cancel" variant="ghost" disabled={deleting} onPress={() => {
            setShowDeletion(false);
            setConfirmation("");
            setDeletionError("");
          }} />
        </>
      ) : <AppButton label="Review account deletion" variant="secondary" onPress={() => setShowDeletion(true)}
        testID="settings-deletion-open" />}
    </SectionCard>
  );
}
