import { mustRecheckMutation } from "@illamhelp/shared-types";
import { asError } from "./utils";
import { useRef, useState, type JSX } from "react";
import { Alert, Text } from "react-native";
import { requestAccountDeletion } from "./api";
import { AppButton, Banner, InputField, SectionCard } from "./components";
import { useAppStyles } from "./theme-context";

export function AccountDeletionCard({ accessToken, onSignOut }: {
  accessToken: string;
  onSignOut: () => boolean;
}): JSX.Element {
  const styles = useAppStyles();
  const [showDeletion, setShowDeletion] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [deletionError, setDeletionError] = useState("");
  const inFlight = useRef(false);
  const deleteAccount = async (): Promise<void> => {
    if (unconfirmed || inFlight.current || confirmation !== "DELETE") return;
    inFlight.current = true;
    setDeleting(true);
    setDeletionError("");
    try {
      await requestAccountDeletion(confirmation, accessToken);
      if (!onSignOut()) return;
      Alert.alert("Account deletion requested", "You’re signed out. Stored files may take longer to clear.");
    } catch (requestError) {
      setConfirmation("");
      setUnconfirmed(mustRecheckMutation(requestError));
      setDeletionError(asError(requestError, "We couldn’t confirm deletion. Sign out and sign back in to check your account."));
    } finally {
      inFlight.current = false;
      setDeleting(false);
    }
  };

  return (
    <SectionCard title="Delete your account">
      <Text style={styles.cardBodyMuted}>Permanently remove your profile, jobs you posted, uploads, and sign-in. Finish or cancel active bookings first.</Text>
      {unconfirmed ? (
        <>
          <Banner tone="error" message={deletionError} />
          <AppButton label="Sign out to check account" onPress={onSignOut} testID="settings-deletion-recheck" />
        </>
      ) : showDeletion ? (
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
