import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SAFETY_COPY, SAFETY_REASONS, type SafetyReportReason, type SafetySubjectType } from "@illamhelp/shared-types";

import { ApiRequestError, blockMember, reportSafety } from "./api";
import { AppButton, Banner, InputField } from "./components";
import { useAppStyles } from "./theme-context";
import { asError, shouldForceSignOut } from "./utils";

export type SafetySession = { accessToken: string; onSessionInvalid: () => void };
type ReportTarget = { subjectType: SafetySubjectType; subjectId: string; label: string };

export function ReportForm({
  subjectType, subjectId, label, accessToken, onSessionInvalid, onClose
}: SafetySession & ReportTarget & { onClose: () => void }) {
  const styles = useAppStyles();
  const [reason, setReason] = useState<SafetyReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const pending = useRef(false);
  const locked = sending || retry;
  const submit = async () => {
    if (!reason || pending.current || reference) return;
    pending.current = true;
    setSending(true);
    setError("");
    try {
      const receipt = await reportSafety({ subjectType, subjectId, reason, details }, accessToken);
      setDetails("");
      setReference(receipt.id);
    } catch (cause) {
      if (shouldForceSignOut(cause)) return onSessionInvalid();
      // A lost response can follow a committed report. Retry the exact same filing.
      setRetry(!(cause instanceof ApiRequestError) || cause.status === 408 || cause.status >= 500);
      setError(asError(cause, SAFETY_COPY.uncertain));
    } finally {
      pending.current = false;
      setSending(false);
    }
  };
  if (reference) return <View style={styles.stackSmall}>
    <Banner tone="success" message="Report received. Save your case reference." />
    <Text style={styles.dataTitle} selectable testID="safety-reference">{reference}</Text>
    <AppButton label="Done" variant="secondary" onPress={onClose} />
  </View>;
  return <View style={styles.stackSmall} testID="safety-report-form">
    <Text accessibilityRole="header" style={styles.dataTitle}>{label}</Text>
    <Text style={styles.cardBody}>{SAFETY_COPY.urgent}</Text>
    <Text style={styles.cardBodyMuted}>{SAFETY_COPY.privacy}</Text>
    <Text style={styles.dataTitle}>What happened?</Text>
    <View style={styles.roleRow} accessibilityRole="radiogroup">
      {SAFETY_REASONS.map(({ value, label: choice }) => (
        <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: reason === value, disabled: locked }}
          style={[styles.roleChip, { maxWidth: "100%" }, reason === value && styles.roleChipSelected]}
          disabled={locked} onPress={() => setReason(value)} testID={`safety-reason-${value}`}>
          <Text style={[styles.roleChipLabel, reason === value && styles.roleChipLabelSelected]}>{choice}</Text>
        </Pressable>
      ))}
    </View>
    <InputField label="Details (optional)" editable={!locked} value={details} maxLength={500} multiline autoComplete="off"
      onChangeText={setDetails} autoCapitalize="sentences" testID="safety-details" />
    <Text style={styles.cardBodyMuted}>{SAFETY_COPY.details} {details.length}/500</Text>
    {error ? <Banner tone="error" message={error} /> : null}
    <AppButton label={retry ? "Retry report" : "Send report"} disabled={!reason || sending} loading={sending}
      onPress={() => void submit()} testID="safety-submit" />
    <AppButton label="Cancel" variant="ghost" disabled={sending} onPress={onClose} />
  </View>;
}

export function SafetyActions({
  block, disabled, ...target
}: SafetySession & ReportTarget & {
  block?: { userId: string; name: string; onBlocked: () => void };
  disabled?: boolean;
}) {
  const styles = useAppStyles();
  const [mode, setMode] = useState<"report" | "block" | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const confirmBlock = async () => {
    if (!block || blocking || disabled) return;
    setBlocking(true);
    setError("");
    try {
      await blockMember(block.userId, target.accessToken);
      setBlocked(true);
      setMode(null);
      block.onBlocked();
    } catch (cause) {
      if (shouldForceSignOut(cause)) return target.onSessionInvalid();
      setError(asError(cause, SAFETY_COPY.blockError));
    } finally {
      setBlocking(false);
    }
  };
  if (mode === "report") return <ReportForm {...target} onClose={() => setMode(null)} />;
  if (mode === "block" && block) return <View style={styles.stackSmall}>
    <Text style={styles.dataTitle}>Block {block.name}?</Text>
    <Text style={styles.cardBody}>{SAFETY_COPY.block}</Text>
    <Text style={styles.cardBodyMuted}>{SAFETY_COPY.blockAdvice}</Text>
    {error ? <Banner tone="error" message={error} /> : null}
    <AppButton label="Block member" disabled={disabled || blocking} loading={blocking}
      onPress={() => void confirmBlock()} testID={`safety-confirm-block-${block.userId}`} />
    <AppButton label="Cancel" variant="ghost" disabled={blocking} onPress={() => setMode(null)} />
  </View>;
  return <View style={styles.roleRow}>
    <AppButton label={target.label} variant="ghost" onPress={() => setMode("report")}
      testID={`safety-report-${target.subjectType}-${target.subjectId}`} />
    {block && !blocked ? <AppButton label="Block member" variant="ghost" disabled={disabled}
      accessibilityLabel={`Block ${block.name}`} onPress={() => { setError(""); setMode("block"); }}
      testID={`safety-block-${block.userId}`} /> : null}
  </View>;
}
