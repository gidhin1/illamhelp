"use client";

import { SAFETY_COPY, SAFETY_REASONS, type SafetyReportReason, type SafetySubjectType } from "@illamhelp/shared-types";
import { Dialog } from "@illamhelp/ui-web/dialog";
import { useId, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { readAccessToken } from "@/components/session/session-storage";
import { Banner, Button, Field, SelectInput, TextArea } from "@/components/ui/primitives";
import { ApiRequestError, blockMember, reportSafetyConcern } from "@/lib/api";
import { hostedSessionMarker, WEB_SESSION } from "@/lib/member-session";

type Subject = {
  subjectType: SafetySubjectType;
  subjectId: string;
  label: string;
  member?: { handle: string; name: string; onBlocked: () => void };
};

export function SafetyActions({ disabled, ...subject }: Subject & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { user, accessToken, hostedLogin } = useSession();
  const { subjectType, subjectId, label, member } = subject;
  if (!user || !accessToken || member?.handle === user.publicUserId) return null;
  const action = member ? "Report or block" : `Report ${label}`;
  return <>
    <Button type="button" variant="ghost" disabled={disabled} aria-haspopup="dialog"
      aria-label={member ? `${action} ${member.name}` : action}
      onClick={() => setOpen(true)}>{action}</Button>
    {open && <SafetyDialog key={JSON.stringify([user.publicUserId, hostedLogin, subjectType, subjectId])}
      {...subject} token={accessToken} login={hostedLogin} onClose={() => setOpen(false)} />}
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

function SafetyDialog({ subjectType, subjectId, label, member, token, login, onClose }: Subject & {
  token: string; login: string | null; onClose: () => void;
}) {
  const titleId = useId();
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState<SafetyReportReason | "">("");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [changedLogin, setChangedLogin] = useState(false);

  function sameLogin() {
    return token === WEB_SESSION
      ? !!login && hostedSessionMarker() === login && !readAccessToken()
      : readAccessToken() === token;
  }

  async function submit() {
    if (sending || changedLogin) return;
    if (!sameLogin()) return setChangedLogin(true);
    setSending(true);
    setError("");
    try {
      if (blocking && member) {
        await blockMember(member.handle, token, login);
        if (!sameLogin()) return setChangedLogin(true);
        onClose();
        member.onBlocked();
      } else if (reason && !reference) {
        const note = details.trim();
        const receipt = await reportSafetyConcern({
          subjectType, subjectId, reason, ...(note ? { details: note } : {})
        }, token, login);
        if (!sameLogin()) return setChangedLogin(true);
        setDetails("");
        setReference(receipt.id);
      }
    } catch (cause) {
      if (!sameLogin()) setChangedLogin(true);
      else {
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
      : reference ? "Report received" : `Report ${label}`}</h2>
    {changedLogin ? <>
      <Banner tone="error">Reload the page to check which account you’re using.</Banner>
      <Button type="button" onClick={() => window.location.reload()}>Reload page</Button>
    </> : <>
      {reference && <div role="status" className="stack">
        <p>Save your case reference.</p>
        <strong style={{ overflowWrap: "anywhere" }}>{reference}</strong>
      </div>}
      {blocking ? <>
        <p>{SAFETY_COPY.block}</p>
        {!reference && <p className="muted-text">{SAFETY_COPY.blockAdvice}</p>}
      </> : <>
        <p>{SAFETY_COPY.urgent}</p>
        {member && <Button type="button" variant="secondary" disabled={sending}
          onClick={() => { setError(""); setBlocking(true); }}>Block {member.name}</Button>}
        {!reference && <>
          <p className="muted-text">{SAFETY_COPY.privacy}</p>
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
      {error && <Banner tone="error">{error}</Banner>}
      <div className="people-card-actions">
        {blocking ? <>
          <Button type="button" variant="ghost" disabled={sending} onClick={() => { setBlocking(false); setError(""); }}>Go back</Button>
          <Button type="button" variant="danger" loading={sending} onClick={() => void submit()}>Block member</Button>
        </> : reference ? <Button type="button" onClick={close}>Done</Button> : <>
          <Button type="button" variant="ghost" disabled={sending} onClick={close}>Cancel</Button>
          <Button type="button" disabled={!reason} loading={sending} onClick={() => void submit()}>{retry ? "Retry report" : "Send report"}</Button>
        </>}
      </div>
    </>}
  </Dialog>;
}
