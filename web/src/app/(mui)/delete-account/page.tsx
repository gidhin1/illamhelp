"use client";

import { formatUiError, mustRecheckMutation } from "@illamhelp/shared-types";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { PageShell } from "@/components/PageShell";
import { useSession } from "@/components/session/SessionProvider";
import { loginSignal, readAccessToken, sameDirectLogin } from "@/components/session/session-storage";
import { Banner, Button, Card, SectionHeader } from "@/components/ui/primitives";
import { requestAccountDeletion } from "@/lib/api";
import { CONFIRMED_LOGIN_HEADER, hostedMarkerFor, hostedSession, hostedSessionMarker } from "@/lib/member-session";

export default function DeleteAccountPage(): JSX.Element {
  const { accessToken, hostedLogin, loading, finishAccountDeletion } = useSession();
  const [confirmation, setConfirmation] = useState<{
    text: string; token: string; marker: string | null; signal: string | null
  }>();
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [onboardingSession, setOnboardingSession] = useState<string | null>(null);
  const token = accessToken ?? (onboardingSession ? hostedSession(onboardingSession) : null);
  const marker = accessToken ? hostedLogin : onboardingSession;

  useEffect(() => {
    const marker = hostedSessionMarker();
    if (loading || accessToken || !marker) return;
    const controller = new AbortController();
    void fetch("/api/member/auth/member-onboarding", { cache: "no-store", signal: controller.signal,
      headers: { [CONFIRMED_LOGIN_HEADER]: marker } })
      .then((response) => {
        if (!controller.signal.aborted && response.ok && hostedSessionMarker() === marker) setOnboardingSession(marker);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [accessToken, loading]);

  function sameLogin(): boolean {
    if (!confirmation || confirmation.token !== token || confirmation.marker !== marker
      || confirmation.signal !== loginSignal()) return false;
    return hostedMarkerFor(token)
      ? !!marker && hostedSessionMarker() === marker && !readAccessToken()
      : !!token && readAccessToken() === token;
  }

  function requireReload(): void {
    setConfirmation(undefined);
    setUnconfirmed(true);
    setError("Your sign-in changed. Reload to check which account you’re using.");
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (unconfirmed || !token || confirmation?.text !== "DELETE" || submitting) return;
    if (!sameLogin()) return requireReload();
    setSubmitting(true);
    setError("");
    try {
      await requestAccountDeletion(confirmation.text, token, marker);
      // Submission is bound to the exact confirmation. Only the accepted
      // receipt may follow an in-place rotation of this same direct login.
      const current = readAccessToken();
      if (confirmation.signal !== loginSignal()) return requireReload();
      const rotated = !marker && current && current !== token && sameDirectLogin(token, current);
      if (!rotated && !sameLogin()) return requireReload();
      finishAccountDeletion(rotated ? current : token);
      setAccepted(true);
    } catch (requestError) {
      if (!sameLogin()) return requireReload();
      setUnconfirmed(mustRecheckMutation(requestError));
      setConfirmation(undefined);
      setError(formatUiError(requestError, "We couldn’t confirm deletion. Reload and check your account before sending another request."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageShell>
      <section className="section">
        <div className="container stack settings-feed">
          <SectionHeader title="Delete your IllamHelp account" />
          <Card variant="action" className="stack">
            {accepted ? <Banner tone="success">Account deletion requested. You’re signed out. Stored files may take longer to clear.</Banner> : (
              <>
                <p>Deleting your account permanently removes your profile, jobs you posted, uploads, and sign-in.</p>
                <p>Finish or cancel active bookings before requesting deletion.</p>
                {error ? <Banner tone="error">{error}</Banner> : null}
                {unconfirmed ? (
                  <Button type="button" onClick={() => window.location.reload()}>Reload account</Button>
                ) : loading ? <p role="status">Checking sign-in…</p> : token ? (
                  <form className="stack" onSubmit={submit}>
                    <label className="field">
                      <span className="field-label">Type DELETE to confirm</span>
                      <input value={confirmation?.text ?? ""} disabled={submitting} onChange={(event) => {
                        const text = event.target.value;
                        const signal = loginSignal();
                        setConfirmation(current => text ? { ...(current ?? { token, marker, signal }), text } : undefined);
                      }}
                        required maxLength={6} autoComplete="off" spellCheck={false} />
                    </label>
                    <div className="alert-actions">
                      <Button type="submit" variant="secondary" disabled={submitting || confirmation?.text !== "DELETE"}>
                        {submitting ? "Submitting…" : "Permanently delete account"}
                      </Button>
                      <Link className="button ghost" href={!accessToken && onboardingSession ? "/auth/onboarding" : "/settings"}>Go back</Link>
                    </div>
                  </form>
                ) : <div><Link className="button" href="/auth/login?next=%2Fdelete-account">Sign in to delete your account</Link></div>}
              </>
            )}
          </Card>
        </div>
      </section>
    </PageShell>
  );
}
