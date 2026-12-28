"use client";

import { signInFailure } from "@illamhelp/shared-types/sign-in";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";

import { PageShell } from "@/components/PageShell";
import { useSession } from "@/components/session/SessionProvider";
import { accessFeedback, readStaffCopy, StaffRecovery, type StaffCopy } from "@/components/session/staff-copy";
import { Banner, Button, Card, Field, SectionHeader, TextInput } from "@/components/ui/primitives";
import { ApiRequestError, login } from "@/lib/api";

function signInMessage(error: unknown, { shared, access }: StaffCopy) {
  if (error instanceof ApiRequestError && error.statusCode === 403 && error.code === "STAFF_ACCESS_UNAVAILABLE") {
    return access.contactAdmin;
  }
  const reason = signInFailure(error);
  return reason === "invalidCredentials" ? access.invalidCredentials : shared[reason];
}

export default function AdminLoginPage(): React.JSX.Element {
  const router = useRouter();
  const { hasAdminAccess, loading, verifying, user, loginId, error, refreshUser, signOut } = useSession();
  const [blocked, setBlocked] = useState(false);
  const copy = blocked ? null : readStaffCopy();
  if (!copy && !blocked) setBlocked(true);

  // Only the verified operator can enter the workspace. A late exchange is not proof of access.
  useEffect(() => {
    if (!loading && user && hasAdminAccess) router.replace("/");
  }, [hasAdminAccess, loading, router, user]);

  return (
    <PageShell>
      <section className="section">
        <div className="container" style={{ maxWidth: "640px", overflowWrap: "anywhere" }}>
          {!copy ? <StaffRecovery signOut={loginId ? signOut : undefined} /> : (
            <>
              <SectionHeader eyebrow={copy.access.area} title={copy.shared.signIn} subtitle={copy.access.instructions} />
              <Card className="stack">
                {user && !hasAdminAccess && <Banner tone="error">{copy.access.adminDetails}</Banner>}
                {(loading && !verifying) || hasAdminAccess ? <p role="status">{copy.access.checking}</p>
                  : loginId && error ? (
                    <>
                      <Banner tone="error">{accessFeedback(copy, error)}</Banner>
                      <Button type="button" onClick={() => void refreshUser()}>{copy.access.retry}</Button>
                    </>
                  ) : <SignInForm copy={copy} block={() => setBlocked(true)} />}
                {loginId && <Button type="button" variant="secondary" onClick={signOut}>{copy.access.signOut}</Button>}
              </Card>
            </>
          )}
        </div>
      </section>
    </PageShell>
  );
}

function SignInForm({ copy, block }: { copy: StaffCopy; block: () => void }) {
  const { shared, access } = copy;
  const { applyAuthSession, error: sessionError } = useSession();
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState<"username" | "password" | "code" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const leavePage = () => {
      pending.current?.abort();
      pending.current = null;
      setSubmitting(false);
      if (usernameInput.current) usernameInput.current.value = "";
      if (passwordInput.current) passwordInput.current.value = "";
      if (codeInput.current) codeInput.current.value = "";
    };
    window.addEventListener("pagehide", leavePage);
    return () => {
      pending.current?.abort();
      window.removeEventListener("pagehide", leavePage);
    };
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending.current) return;
    if (!readStaffCopy()) return block();
    const usernameField = usernameInput.current;
    const passwordField = passwordInput.current;
    const codeField = codeInput.current;
    if (!usernameField || !passwordField || !codeField) return;
    const username = usernameField.value.trim();
    const password = passwordField.value;
    const otp = codeField.value;
    setError(null);
    const problem = !username ? "username" : !password.trim() ? "password" : !/^[0-9]{6}$/.test(otp) ? "code" : null;
    setInvalid(problem);
    if (problem) {
      const input = { username: usernameField, password: passwordField, code: codeField }[problem];
      input.focus();
      return;
    }

    const attempt = new AbortController();
    pending.current = attempt;
    setSubmitting(true);
    passwordField.value = "";
    codeField.value = "";
    try {
      await applyAuthSession(() => login({ username, password, otp }), attempt.signal);
      if (!attempt.signal.aborted && !readStaffCopy()) block();
    } catch (requestError) {
      if (attempt.signal.aborted) return;
      if (!readStaffCopy()) return block();
      setError(signInMessage(requestError, copy));
    } finally {
      if (pending.current === attempt) pending.current = null;
      if (!attempt.signal.aborted) setSubmitting(false);
    }
  }

  const feedback = error ?? (sessionError && accessFeedback(copy, sessionError));
  return (
    <form method="post" onSubmit={onSubmit} noValidate className="stack" onChange={() => {
      setInvalid(null);
      setError(null);
    }}>
      <Field label={shared.username} error={invalid === "username" ? shared.missingUser : undefined}>
        <TextInput ref={usernameInput} required disabled={submitting} autoComplete="username"
          autoCapitalize="none" spellCheck={false} />
      </Field>
      <Field label={shared.password} error={invalid === "password" ? shared.missingPassword : undefined}>
        <TextInput ref={passwordInput} required disabled={submitting} type="password" autoComplete="current-password" />
      </Field>
      <Field label={access.authenticator} hint={access.codeHint} error={invalid === "code" ? access.invalidCode : undefined}>
        <TextInput ref={codeInput} required disabled={submitting} autoComplete="one-time-code" inputMode="numeric"
          pattern="[0-9]{6}" />
      </Field>
      {!invalid && !submitting && feedback && <Banner tone="error">{feedback}</Banner>}
      <Button type="submit" disabled={submitting}>{submitting ? shared.signingIn : shared.signIn}</Button>
    </form>
  );
}
