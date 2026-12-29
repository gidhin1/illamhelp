import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { jobAddressReview } from "@illamhelp/shared-types";
import { safeJobText } from "@illamhelp/shared-types/job-copy";
import { jobDetails as copy } from "@illamhelp/shared-types/messages/jobDetails";
import { changeJobAddressSharing, getJobAddress, type JobRecord } from "./api";
import { AppButton, Banner } from "./components";
import { useAppStyles } from "./theme-context";

export function JobAddressPanel({ job, viewer, accessToken, onChanged, onSessionInvalid }: {
  job: JobRecord; viewer: string; accessToken: string; onChanged: () => void; onSessionInvalid: () => void;
}) {
  const styles = useAppStyles();
  const review = useMemo(() => jobAddressReview(job, viewer, {
    read: signal => getJobAddress(job.id, accessToken, signal),
    write: choice => changeJobAddressSharing(job.id, choice, accessToken)
  }), [job, viewer, accessToken]);
  const { busy, record, failed } = useSyncExternalStore(review.subscribe, review.snapshot, review.snapshot);

  useLayoutEffect(() => {
    if (!review.available) return;
    const state = AppState.addEventListener("change", next => { if (next !== "active") review.close(); });
    const blur = Platform.OS === "android" ? AppState.addEventListener("blur", review.close) : null;
    return () => {
      state.remove();
      blur?.remove();
      review.close();
    };
  }, [review]);

  if (!review.available) return null;
  const run = async (operation: typeof review.read) => {
    if (AppState.currentState && AppState.currentState !== "active") return;
    const result = await operation();
    if (result === "changed") onChanged();
    if (result === "expired") onSessionInvalid();
  };

  return (
    <View style={styles.stackSmall} testID="job-address">
      {failed && <Banner tone="error" message={copy.addressError} />}
      {record?.address ? (
        <>
          <Text style={styles.dataTitle} accessibilityRole="header">{copy.addressJob({ title: safeJobText(job.title) })}</Text>
          {review.owner && <Text style={styles.cardBody}>
            {copy.addressRecipient({ member: safeJobText(job.assignedProviderUserId) })}
          </Text>}
          <Text style={styles.cardBody} testID="job-address-value">{safeJobText(record.address)}</Text>
          {review.owner && (
            <>
              <Text style={styles.cardBody} accessibilityLiveRegion="polite">
                {!record.shared ? copy.addressPrivate : record.canShare && !job.bookingPaused ? copy.addressShared : copy.addressPaused}
              </Text>
              <Text style={styles.cardBodyMuted}>{copy.addressScope}</Text>
              {review.canUpdate(record) && (
                <AppButton wrapLabel label={record.shared ? copy.stopAddress : copy.shareAddress}
                  testID="job-address-change" onPress={() => void run(review.update)} />
              )}
            </>
          )}
          <AppButton wrapLabel variant="ghost" label={copy.hideAddress} onPress={review.close} testID="job-address-hide" />
        </>
      ) : (
        <>
          {record && <Text style={styles.cardBodyMuted} accessibilityLiveRegion="polite">{copy.addressDenied}</Text>}
          <AppButton wrapLabel variant="secondary" disabled={busy}
            label={busy ? copy.addressLoading : review.owner ? copy.reviewAddress : copy.viewAddress}
            testID="job-address-open" onPress={() => void run(review.read)} />
        </>
      )}
    </View>
  );
}
