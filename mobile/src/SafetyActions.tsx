import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  SAFETY_COPY, SAFETY_REASONS, SAFETY_SUBJECTS, safetyReportConfirmation, safetySubjectError,
  type SafetyReportReason, type SafetyReportReceipt, type SafetySubjectType
} from "@illamhelp/shared-types";

import { ApiRequestError, blockMember, reportSafety } from "./api";
import { AppButton, Banner, InputField } from "./components";
import { useAppStyles } from "./theme-context";
import { asError, shouldForceSignOut } from "./utils";

export type SafetySession = { accessToken: string; onSessionInvalid: () => void };
type ReportTarget = { subjectType: SafetySubjectType; subjectId: string; label: string };
type ManualTarget = { subjectType?: never; subjectId?: never; label: string };

function SafetyChoices<T extends string>({ label, options, value, disabled, onChoose, testID }: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  disabled: boolean;
  onChoose: (next: T) => void;
  testID: string;
}) {
  const styles = useAppStyles();
  return <>
    <Text style={styles.dataTitle}>{label}</Text>
    <View style={styles.roleRow} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(option => (
        <Pressable key={option.value} accessibilityRole="radio"
          accessibilityState={{ checked: value === option.value, disabled }}
          style={[styles.roleChip, { maxWidth: "100%" }, value === option.value && styles.roleChipSelected]}
          disabled={disabled} onPress={() => onChoose(option.value)} testID={`${testID}-${option.value}`}>
          <Text style={[styles.roleChipLabel, value === option.value && styles.roleChipLabelSelected]}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  </>;
}

export function ReportForm({
  subjectType: fixedType, subjectId: fixedId, label, accessToken, onSessionInvalid, onClose, onReceived
}: SafetySession & (ReportTarget | ManualTarget) & { onClose: () => void; onReceived?: () => void }) {
  const styles = useAppStyles();
  const [type, setType] = useState<SafetySubjectType>("member");
  const [input, setInput] = useState("");
  const [checkedId, setCheckedId] = useState(false);
  const subjectType = fixedType ?? type;
  const subjectId = fixedId ?? input.trim();
  const field = fixedType ? undefined : SAFETY_SUBJECTS.find(item => item.value === type);
  const invalid = field ? safetySubjectError(type, subjectId) : "";
  const [reason, setReason] = useState<SafetyReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<SafetyReportReceipt | null>(null);
  useEffect(() => {
    if (report) onReceived?.();
  }, [report, onReceived]);
  const pending = useRef(false);
  const locked = sending || retry;
  const submit = async () => {
    if (!reason || invalid || pending.current || report) return;
    pending.current = true;
    setSending(true);
    setError("");
    try {
      const receipt = await reportSafety({ subjectType, subjectId, reason, details }, accessToken);
      setInput("");
      setDetails("");
      setReport(receipt);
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
  if (report) return <View style={styles.stackSmall}>
    <Banner tone={report.status === "received" ? "success" : "info"}
      message={`${safetyReportConfirmation(report.status)}. ${SAFETY_COPY.received}`} />
    <Text style={styles.dataTitle} selectable testID="safety-reference">{report.id}</Text>
    <AppButton label="Done" variant="secondary" onPress={onClose} />
  </View>;
  return <View style={styles.stackSmall} testID="safety-report-form">
    <Text accessibilityRole="header" style={styles.dataTitle}>{label}</Text>
    <Text style={styles.cardBody}>{SAFETY_COPY.urgent}</Text>
    <Text style={styles.cardBodyMuted}>{SAFETY_COPY.privacy}</Text>
    {field ? <>
      <SafetyChoices label="What are you reporting?" options={SAFETY_SUBJECTS} value={type}
        disabled={locked} testID="safety-subject" onChoose={next => {
          if (type === next) return;
          setInput("");
          setCheckedId(false);
          setType(next);
          setError("");
        }} />
      <InputField label={field.field} editable={!locked} value={input} autoComplete="off" testID="safety-subject-id"
        onBlur={() => setCheckedId(true)} onChangeText={text => { setInput(text); setError(""); }} />
      <Text style={styles.cardBodyMuted}>{field.hint}</Text>
      {checkedId && invalid ? <Banner tone="error" message={invalid} /> : null}
    </> : null}
    <SafetyChoices label="What happened?" options={SAFETY_REASONS} value={reason} onChoose={choice => {
      setReason(choice);
      setError("");
    }} disabled={locked} testID="safety-reason" />
    <InputField label="Details (optional)" editable={!locked} value={details} maxLength={500} multiline autoComplete="off"
      onChangeText={text => { setDetails(text); setError(""); }} autoCapitalize="sentences" testID="safety-details" />
    <Text style={styles.cardBodyMuted}>{SAFETY_COPY.details} {details.length}/500</Text>
    {error ? <Banner tone="error" message={error} /> : null}
    <AppButton label={retry ? "Retry report" : "Send report"} disabled={!reason || !!invalid || sending} loading={sending}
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
