"use client";

import { formatUiError, mustRecheckMutation } from "@illamhelp/shared-types";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { PageShell } from "@/components/PageShell";
import { useSession } from "@/components/session/SessionProvider";
import { Banner, Button, Card, SectionHeader } from "@/components/ui/primitives";
import { requestAccountDeletion } from "@/lib/api";
import { WEB_SESSION, WEB_SESSION_MARKER } from "@/lib/member-session";

export default function DeleteAccountPage(): JSX.Element {
  const { accessToken, loading, finishAccountDeletion } = useSession();
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [onboardingSession, setOnboardingSession] = useState(false);
  const token = accessToken ?? (onboardingSession ? WEB_SESSION : null);

  useEffect(() => {
    if (loading || accessToken || !document.cookie.split(";").some((entry) => entry.trim() === `${WEB_SESSION_MARKER}=1`)) return;
    const controller = new AbortController();
    void fetch("/api/member/auth/member-onboarding", { cache: "no-store", signal: controller.signal })
      .then((response) => setOnboardingSession(response.ok))
      .catch(() => {});
    return () => controller.abort();
  }, [accessToken, loading]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (unconfirmed || !token || confirmation !== "DELETE" || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await requestAccountDeletion(confirmation, token);
      finishAccountDeletion(token);
      setAccepted(true);
    } catch (requestError) {
      setUnconfirmed(mustRecheckMutation(requestError));
      setConfirmation("");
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
                      <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
                        required maxLength={6} autoComplete="off" spellCheck={false} />
                    </label>
                    <div className="alert-actions">
                      <Button type="submit" variant="secondary" disabled={submitting || confirmation !== "DELETE"}>
                        {submitting ? "Submitting…" : "Permanently delete account"}
                      </Button>
                      <Link className="button ghost" href={onboardingSession ? "/auth/onboarding" : "/settings"}>Go back</Link>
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
