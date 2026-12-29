import { needsPageRestart, SAFETY_COPY, type SafetyReportPage } from "@illamhelp/shared-types";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { ApiRequestError, formatDate, listSafetyReports } from "./api";
import { AppButton, Banner, SectionCard, StatusLabel } from "./components";
import { ReportForm, type SafetySession } from "./SafetyActions";
import { useAppStyles } from "./theme-context";
import { asError, shouldForceSignOut } from "./utils";

type HelpSafetyProps = SafetySession & { onReveal: () => void };

function ReportHistory({ accessToken, onSessionInvalid, onClose, onReveal }: HelpSafetyProps & { onClose: () => void }) {
  const styles = useAppStyles();
  const [request, setRequest] = useState<{ cursor?: string }>({});
  const [page, setPage] = useState<SafetyReportPage | null>(null);
  const [error, setError] = useState<{ message: string; restart: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError(null);
    void listSafetyReports(accessToken, request.cursor, controller.signal).then(result => {
      if (!controller.signal.aborted) setPage(result);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      if (shouldForceSignOut(cause)) return onSessionInvalid();
      const restart = needsPageRestart(cause) || (!!request.cursor && cause instanceof ApiRequestError && cause.status === 400);
      setError({
        restart,
        message: restart ? "This page has expired. Open the latest reports to start again."
          : asError(cause, "We couldn’t load your reports. Try again.")
      });
    });
    return () => controller.abort();
  }, [accessToken, onSessionInvalid, request]);

  const older = page?.nextCursor;
  function load(cursor?: string) {
    setRequest({ cursor });
    onReveal();
  }
  return <View style={styles.stackSmall} testID="safety-history">
    <Text accessibilityRole="header" style={styles.dataTitle}>My reports</Text>
    <Text style={styles.cardBodyMuted}>{SAFETY_COPY.historyHint}</Text>
    {error ? <>
      <Banner tone="error" message={error.message} />
      {!error.restart && <AppButton label="Retry" variant="secondary" onPress={() => load(request.cursor)} />}
    </> : page ? <>
      {page.items.length === 0 && <Text style={styles.cardBody} accessibilityLiveRegion="polite">No reports yet.</Text>}
      {page.items.map(receipt => (
        <View key={receipt.id} style={styles.alertRow}>
          <Text style={styles.fieldLabel}>{SAFETY_COPY.submitted} {formatDate(receipt.createdAt)}</Text>
          <Text selectable style={styles.cardBody}>{receipt.id}</Text>
          <StatusLabel label={SAFETY_COPY.status[receipt.status]} />
        </View>
      ))}
      {older && <AppButton label="Older reports" variant="secondary" testID="safety-older" onPress={() => load(older)} />}
    </> : <Text style={styles.cardBody} accessibilityLiveRegion="polite">Loading reports…</Text>}
    {((page || error) && (request.cursor || error?.restart)) ? (
      <AppButton label="Latest reports" variant="secondary" onPress={() => load()} testID="safety-latest" />
    ) : null}
    <AppButton label="Close" variant="ghost" onPress={onClose} testID="safety-history-close" />
  </View>;
}

export function HelpSafety({ onReveal, ...session }: HelpSafetyProps) {
  const [mode, setMode] = useState<"report" | "history" | null>(null);
  function select(next: typeof mode) {
    setMode(next);
    onReveal();
  }
  const close = () => select(null);
  return <SectionCard title="Safety reports" testID="help-safety"
    subtitle={!mode ? "Use a saved ID to report a blocked member or a removed item." : undefined}>
    {mode === "report" ? (
      <ReportForm {...session} label="Report a concern" onClose={close} onReceived={onReveal} />
    ) : mode === "history" ? (
      <ReportHistory {...session} onClose={close} onReveal={onReveal} />
    ) : <>
      <AppButton label="Report a concern" onPress={() => select("report")} testID="help-report" />
      <AppButton label="My reports" variant="secondary" onPress={() => select("history")} testID="help-my-reports" />
    </>}
  </SectionCard>;
}
