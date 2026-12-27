import { deletion } from "@illamhelp/shared-types/messages/deletion";
import { deletionRecovery, readDeletion } from "@illamhelp/shared-types/messages/deletionRecovery";
import { mustRecheckMutation } from "@illamhelp/shared-types";
import { asError } from "./utils";
import { useRef, useState, type JSX } from "react";
import { Alert, Text } from "react-native";
import { requestAccountDeletion } from "./api";
import { AppButton, Banner, InputField, SectionCard } from "./components";
import { useAppStyles } from "./theme-context";

type DeletionProps = { accessToken: string; onSignOut: () => boolean };

export function AccountDeletionCard(props: DeletionProps): JSX.Element {
  const [blocked, setBlocked] = useState(false);
  const copy = blocked ? null : readDeletion(deletion);
  if (!copy) {
    return (
      <SectionCard title={deletionRecovery.title}>
        <Banner tone="error" message={deletionRecovery.nativeDetails} />
      </SectionCard>
    );
  }
  return <DeletionReview {...props} copy={copy} block={() => setBlocked(true)} />;
}

function DeletionReview({ accessToken, onSignOut, copy, block }: DeletionProps & {
  copy: typeof deletion;
  block: () => void;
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
    if (!readDeletion(deletion)) return block();
    inFlight.current = true;
    setDeleting(true);
    setDeletionError("");
    try {
      await requestAccountDeletion(confirmation, accessToken);
      if (!onSignOut()) return;
      Alert.alert(copy.nativeAccepted, copy.nativeReceipt);
    } catch (requestError) {
      setConfirmation("");
      setUnconfirmed(mustRecheckMutation(requestError));
      setDeletionError(asError(requestError, copy.nativeUnconfirmed));
    } finally {
      inFlight.current = false;
      setDeleting(false);
    }
  };

  return (
    <SectionCard title={copy.nativeTitle}>
      <Text style={styles.cardBodyMuted}>{copy.nativeSummary}</Text>
      {unconfirmed ? (
        <>
          <Banner tone="error" message={deletionError} />
          <AppButton label={copy.signOut} onPress={onSignOut} testID="settings-deletion-recheck" />
        </>
      ) : showDeletion ? (
        <>
          <InputField label={copy.confirm} value={confirmation} onChangeText={setConfirmation}
            maxLength={6} autoCapitalize="characters" testID="settings-deletion-confirmation" />
          {deletionError ? <Banner tone="error" message={deletionError} /> : null}
          <AppButton label={deleting ? copy.submitting : copy.submit} variant="secondary"
            disabled={confirmation !== "DELETE" || deleting} onPress={() => void deleteAccount()} testID="settings-deletion-submit" />
          <AppButton label={copy.cancel} variant="ghost" disabled={deleting} onPress={() => {
            setShowDeletion(false);
            setConfirmation("");
            setDeletionError("");
          }} />
        </>
      ) : <AppButton label={copy.review} variant="secondary" onPress={() => readDeletion(deletion) ? setShowDeletion(true) : block()}
        testID="settings-deletion-open" />}
    </SectionCard>
  );
}
