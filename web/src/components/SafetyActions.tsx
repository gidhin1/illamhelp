"use client";

import {
  SAFETY_COPY, SAFETY_REASONS, SAFETY_SUBJECTS, safetyReportConfirmation, safetySubjectError,
  type SafetyReportReason, type SafetyReportReceipt, type SafetySubjectType
} from "@illamhelp/shared-types";
import { Dialog } from "@illamhelp/ui-web/dialog";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { readAccessToken, SESSION_CHANGE } from "@/components/session/session-storage";
import { Banner, Button, Field, SelectInput, TextArea, TextInput } from "@/components/ui/primitives";
import { ApiRequestError, blockMember, reportSafetyConcern } from "@/lib/api";
import { hostedMarkerFor, hostedSessionMarker } from "@/lib/member-session";

type Subject = {
  subjectType: SafetySubjectType;
  subjectId: string;
  member?: { handle: string; name: string; onBlocked: () => void };
} & ({ label: string; reportLabel?: never } | { reportLabel: string; label?: never });

function reportAction(subject: Subject): string {
  return subject.reportLabel ?? `Report ${subject.label}`;
}

export function SafetyActions({ disabled, ...subject }: Subject & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { user, accessToken, hostedLogin, loading } = useSession();
  const { subjectType, subjectId, member } = subject;
  if (loading || !user || !accessToken || member?.handle === user.publicUserId) return null;
  const action = member ? "Report or block" : reportAction(subject);
  return <>
    <Button type="button" variant="ghost" disabled={disabled} aria-haspopup="dialog"
      aria-label={member ? `${action} ${member.name}` : action}
      onClick={() => setOpen(true)}>{action}</Button>
    {open && <SafetyDialog key={JSON.stringify([user.publicUserId, hostedLogin, subjectType, subjectId])}
      subject={subject} token={accessToken} login={hostedLogin} onClose={() => setOpen(false)} />}
  </>;
}

// A second tab can replace this login while the dialog is visible or a request is in flight.
export function useSafetyLogin(token: string, login: string | null) {
  const [changedLogin, setChangedLogin] = useState(false);
  const checkLogin = useCallback(() => {
    const valid = hostedMarkerFor(token)
      ? !!login && hostedSessionMarker() === login && !readAccessToken()
      : readAccessToken() === token;
    if (!valid) setChangedLogin(true);
    return valid;
  }, [token, login]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGE) checkLogin();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", checkLogin);
    window.addEventListener("focus", checkLogin);
    document.addEventListener("visibilitychange", checkLogin);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", checkLogin);
      window.removeEventListener("focus", checkLogin);
      document.removeEventListener("visibilitychange", checkLogin);
    };
  }, [checkLogin]);
  return { changedLogin, checkLogin };
}

export function LoginChanged() {
  return <>
    <Banner tone="error">Reload the page to check which account you’re using.</Banner>
    <Button type="button" onClick={() => window.location.reload()}>Reload page</Button>
  </>;
}

function safetyError(error: unknown, blocking: boolean) {
  if (error instanceof ApiRequestError) {
    if (error.statusCode === 429) return "Too many attempts. Wait a few minutes and try again.";
    if (error.statusCode === 401) return "Sign in again and retry.";
    if ([403, 404, 410].includes(error.statusCode)) return "This is no longer available. Refresh the page.";
    if (error.statusCode === 400 && !blocking) return "Check your reason and details, then try again.";
  }
  return blocking ? SAFETY_COPY.blockError : SAFETY_COPY.uncertain;
}

export function SafetyDialog({ subject, token, login, onClose }: {
  subject?: Subject; token: string; login: string | null; onClose: () => void;
}) {
  const titleId = useId();
  const { changedLogin, checkLogin } = useSafetyLogin(token, login);
  const member = subject?.member;
  const [manualType, setManualType] = useState<SafetySubjectType>("member");
  const [manualId, setManualId] = useState("");
  const idField = useRef<HTMLInputElement>(null);
  const [idError, setIdError] = useState("");
  const input = SAFETY_SUBJECTS.find(item => item.value === manualType)!;
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState<SafetyReportReason | "">("");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [report, setReport] = useState<SafetyReportReceipt | null>(null);
  const [error, setError] = useState("");

  async function submit() {
    if (sending || changedLogin || !checkLogin()) return;
    const subjectType = subject?.subjectType ?? manualType;
    const subjectId = subject?.subjectId ?? manualId.trim();
    if (!subject) {
      const issue = safetySubjectError(subjectType, subjectId);
      if (issue) {
        setIdError(issue);
        idField.current?.focus();
        return;
      }
    }
    setSending(true);
    setError("");
    try {
      if (blocking && member) {
        await blockMember(member.handle, token, login);
        if (!checkLogin()) return;
        onClose();
        member.onBlocked();
      } else if (reason && !report) {
        const note = details.trim();
        const receipt = await reportSafetyConcern({
          subjectType, subjectId, reason, ...(note ? { details: note } : {})
        }, token, login);
        if (!checkLogin()) return;
        setManualId("");
        setDetails("");
        setReport(receipt);
      }
    } catch (cause) {
      if (checkLogin()) {
        if (!blocking) setRetry(!(cause instanceof ApiRequestError) || cause.statusCode === 408 || cause.statusCode >= 500);
        setError(safetyError(cause, blocking));
      }
    } finally {
      setSending(false);
    }
  }

  const close = () => { if (!sending) onClose(); };
  return <Dialog open titleId={titleId} onClose={close}>
    <h2 id={titleId}>{changedLogin ? "Sign-in changed" : blocking ? `Block ${member?.name}?`
      : report ? safetyReportConfirmation(report.status) : subject ? reportAction(subject) : "Report a concern"}</h2>
    {changedLogin ? <LoginChanged /> : <>
      <div key={blocking ? "block" : report ? "receipt" : "form"} className="stack safety-dialog-body">
        {report && <div role="status" className="stack">
          <p>{SAFETY_COPY.received}</p>
          <strong style={{ overflowWrap: "anywhere" }}>{report.id}</strong>
        </div>}
        {blocking ? <>
          <p>{SAFETY_COPY.block}</p>
          {!report && <p className="muted-text">{SAFETY_COPY.blockAdvice}</p>}
        </> : <>
          <p>{SAFETY_COPY.urgent}</p>
          {member && <Button type="button" variant="secondary" disabled={sending}
            onClick={() => { setError(""); setBlocking(true); }}>Block {member.name}</Button>}
          {!report && <>
            <p className="muted-text">{SAFETY_COPY.privacy}</p>
            {!subject && <>
              <Field label="What are you reporting?">
                <SelectInput disabled={sending || retry} value={manualType} onChange={event => {
                  setManualType(event.target.value as SafetySubjectType);
                  setManualId("");
                  setIdError("");
                  setError("");
                }}>
                  {SAFETY_SUBJECTS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </SelectInput>
              </Field>
              <Field label={input.field} hint={input.hint} error={idError}>
                <TextInput ref={idField} disabled={sending || retry} value={manualId}
                  autoComplete="off" autoCapitalize="none" spellCheck={false}
                  onChange={event => { setManualId(event.target.value); setIdError(""); setError(""); }} />
              </Field>
            </>}
            <Field label="What happened?">
              <SelectInput disabled={sending || retry} value={reason}
                onChange={event => setReason(event.target.value as SafetyReportReason)}>
                <option value="">Choose a reason</option>
                {SAFETY_REASONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </SelectInput>
            </Field>
            <Field label="Details (optional)" hint={`${SAFETY_COPY.details} ${details.length}/500`}>
              <TextArea disabled={sending || retry} rows={3} value={details} maxLength={500} autoComplete="off"
                onChange={event => setDetails(event.target.value)} />
            </Field>
          </>}
        </>}
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      <div className="people-card-actions">
        {blocking ? <>
          <Button type="button" variant="ghost" disabled={sending} onClick={() => { setBlocking(false); setError(""); }}>Go back</Button>
          <Button type="button" variant="danger" loading={sending} onClick={() => void submit()}>Block member</Button>
        </> : report ? <Button type="button" onClick={close}>Done</Button> : <>
          <Button type="button" variant="ghost" disabled={sending} onClick={close}>Cancel</Button>
          <Button type="button" disabled={!reason} loading={sending} onClick={() => void submit()}>{retry ? "Retry report" : "Send report"}</Button>
        </>}
      </div>
    </>}
  </Dialog>;
}
