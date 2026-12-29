"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { onboarding } from "@illamhelp/shared-types/messages/onboarding";
import { onboardingRecovery, readOnboarding } from "@illamhelp/shared-types/messages/onboardingRecovery";
import { isMemberId } from "@illamhelp/shared-types/registration";
import { AnalyticsConsentBanner } from "@/components/analytics/AnalyticsConsentBanner";
import { SectionHeader } from "@illamhelp/ui-web/section-header";
import { clearHostedMarker, CONFIRMED_LOGIN_HEADER, hostedSessionMarker } from "@/lib/member-session";
import { announceSessionChange, SESSION_CHANGE } from "@/components/session/session-storage";
import styles from "../auth-flow.module.css";

type SetupStatus = { complete: boolean; termsVersion: string; privacyPolicyVersion: string };
const setupPath = "/api/member/auth/member-onboarding";

// Only offer acceptance for the documents linked from this build.
function currentStatus(value: unknown): value is SetupStatus {
  return value !== null && typeof value === "object"
    && "complete" in value && typeof value.complete === "boolean"
    && "termsVersion" in value && value.termsVersion === CURRENT_LEGAL_VERSIONS.terms
    && "privacyPolicyVersion" in value && value.privacyPolicyVersion === CURRENT_LEGAL_VERSIONS.privacyPolicy;
}

export default function MemberOnboardingPage(): JSX.Element {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [login, setLogin] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const copy = blocked ? null : readOnboarding(onboarding);
  const loadError = copy?.loadError;
  const verifyEmail = copy?.verifyEmail;
  // Restoring the bundle in this tab must never restore an old acceptance.
  if (!blocked && !copy) setBlocked(true);

  // Recovery and sign-out must stay bound to the account that opened this page.
  useEffect(() => {
    const marker = hostedSessionMarker();
    if (!marker) {
      window.location.replace("/auth/login");
      return;
    }
    setLogin(marker);
    const check = () => {
      if (hostedSessionMarker() !== marker) window.location.replace("/auth/login?signin=retry");
    };
    const onStorage = (event: StorageEvent) => { if (event.key === SESSION_CHANGE) check(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", check);
    };
  }, []);

  useEffect(() => {
    if (!login || !loadError || hostedSessionMarker() !== login) return;
    const controller = new AbortController();
    void fetch(setupPath, { cache: "no-store", signal: controller.signal,
      headers: { [CONFIRMED_LOGIN_HEADER]: login } }).then(async (response) => {
      if (controller.signal.aborted || hostedSessionMarker() !== login) return;
      if (response.status === 401 || response.status === 404) {
        window.location.replace("/auth/login");
        return;
      }
      if (response.status === 403 && verifyEmail) {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted || hostedSessionMarker() !== login) return;
        if (body?.code === "EMAIL_VERIFICATION_REQUIRED") {
          setUnverified(true);
          setError(verifyEmail);
          return;
        }
      }
      if (!response.ok) throw new Error();
      const setup: unknown = await response.json();
      if (controller.signal.aborted || hostedSessionMarker() !== login) return;
      if (!currentStatus(setup)) throw new Error();
      if (setup.complete) window.location.replace("/jobs/discover");
      else setStatus(setup);
    }).catch(() => {
      if (!controller.signal.aborted && hostedSessionMarker() === login) setError(loadError);
    });
    return () => controller.abort();
  }, [login, loadError, verifyEmail]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!copy || !status || saving || !login) return;
    if (!readOnboarding(onboarding) || !currentStatus(status)) {
      setBlocked(true);
      setAccepted(false);
      setStatus(null);
      return;
    }
    if (login !== hostedSessionMarker()) return window.location.replace("/auth/login?signin=retry");
    const data = new FormData(event.currentTarget);
    if (!accepted || !data.has("acceptedPolicies") || !event.currentTarget.checkValidity()) return;
    const username = String(data.get("username") ?? "").trim();
    if (!isMemberId(username)) return setError(copy.usernameError);
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(setupPath, {
        method: "POST",
        headers: { "Content-Type": "application/json", [CONFIRMED_LOGIN_HEADER]: login },
        body: JSON.stringify({
          username: username.toLowerCase(),
          firstName: String(data.get("firstName") ?? "").trim(),
          lastName: String(data.get("lastName") ?? "").trim(),
          acceptedTermsVersion: status.termsVersion,
          acceptedPrivacyPolicyVersion: status.privacyPolicyVersion
        })
      });
      if (hostedSessionMarker() !== login) return;
      if (response.status === 401) return window.location.replace("/auth/login?signin=retry");
      if (response.status === 409) return setError(copy.usernameTaken);
      if (response.status === 403) {
        const body = await response.json().catch(() => null);
        if (hostedSessionMarker() !== login) return;
        if (body?.code !== "EMAIL_VERIFICATION_REQUIRED") return setError(copy.accessDenied);
        setUnverified(true);
        setStatus(null);
        setAccepted(false);
        return setError(copy.verifyEmail);
      }
      if (response.status === 400) return setError(copy.checkDetails);
      if (!response.ok) throw new Error();
      const receipt: unknown = await response.json();
      if (hostedSessionMarker() !== login) return;
      if (!currentStatus(receipt) || !receipt.complete) throw new Error();
      window.location.replace("/jobs/discover");
    } catch {
      if (hostedSessionMarker() === login) setError(copy.saveError);
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    try {
      if (!login || hostedSessionMarker() !== login) return window.location.replace("/auth/login");
      const response = await fetch("/api/member/logout", {
        method: "POST", headers: { [CONFIRMED_LOGIN_HEADER]: login }
      });
      if (hostedSessionMarker() !== login) return;
      if (!response.ok) throw new Error();
      clearHostedMarker(login);
      announceSessionChange();
      window.location.replace("/auth/login");
    } catch {
      if (hostedSessionMarker() === login) setError(onboardingRecovery.signOutError);
    }
  };

  return (
    <main id="main-content" className={styles.setup}>
      <div className={`container ${styles.container}`}>
        <SectionHeader eyebrow="IllamHelp" title={copy?.title ?? onboardingRecovery.title} subtitle={copy?.subtitle} />
        <div className="card stack login-card">
          {!copy && <div className="banner error" role="alert">{onboardingRecovery.webDetails}</div>}
          {error && (copy || error === onboardingRecovery.signOutError) && (
            <div className="banner error" role="alert">{error}</div>
          )}
          {unverified ? null : !copy || (!status && error) ? (
            <button type="button" className="button" onClick={() => window.location.reload()}>
              {onboardingRecovery.reload}
            </button>
          ) : !status ? (
            <p role="status">{copy.loading}</p>
          ) : (
            <form className="stack" onSubmit={submit}>
              <div className={styles.names}>
                <label className="field">
                  <span className="field-label">{copy.firstName}</span>
                  <input required name="firstName" autoComplete="given-name" minLength={2} maxLength={80} />
                </label>
                <label className="field">
                  <span className="field-label">{copy.lastName}</span>
                  <input name="lastName" autoComplete="family-name" maxLength={80} />
                </label>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="username">{copy.username}</label>
                <input id="username" required name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                  aria-describedby="username-hint" />
                <span id="username-hint" className="field-hint">{copy.usernameHint}</span>
              </div>
              <div>
                <div id="policy-links" className={styles.actions}>
                  <Link className={styles.help} href="/terms" target="_blank">{copy.readTerms}</Link>
                  <Link className={styles.help} href="/privacy-policy" target="_blank">{copy.readPrivacy}</Link>
                </div>
                <label className={styles.acceptance}>
                  <input type="checkbox" required name="acceptedPolicies" aria-describedby="policy-links" autoComplete="off"
                    checked={accepted} onChange={event => setAccepted(event.currentTarget.checked)} />
                  <span>{copy.accept}</span>
                </label>
              </div>
              <div className={styles.actions}>
                <button className="button" type="submit" disabled={saving || !accepted}>
                  {saving ? copy.saving : copy.finish}
                </button>
              </div>
            </form>
          )}
          <div className={styles.exits}>
            <button type="button" className={`button ghost ${styles.provider}`} onClick={signOut}>
              {onboardingRecovery.signOut}
            </button>
            {!unverified && <Link href="/delete-account" className={styles.help}>{onboardingRecovery.reviewDeletion}</Link>}
          </div>
        </div>
        <div className={styles.privacyChoice}><AnalyticsConsentBanner inline /></div>
      </div>
    </main>
  );
}
