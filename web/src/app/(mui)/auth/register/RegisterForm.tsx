"use client";

import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { registration } from "@illamhelp/shared-types/messages/registration";
import { readRegistration, registrationRecovery } from "@illamhelp/shared-types/messages/registrationRecovery";
import { registrationFailure, registrationProblem } from "@illamhelp/shared-types/registration";
import { verificationProblem } from "@illamhelp/shared-types/sign-in";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { PageShell } from "@/components/PageShell";
import { IdentityRecovery, useIdentityCopy } from "@/components/session/IdentityRecovery";
import { AnalyticsConsentBanner } from "@/components/analytics/AnalyticsConsentBanner";
import { LinkButton } from "@/components/ui/LinkButton";
import { Banner, Button, Card, CheckboxInput, Field, SectionHeader, TextInput } from "@/components/ui/primitives";
import { ApiRequestError, register } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { FacebookSignInLink } from "../../../auth/FacebookSignInLink";
import { GoogleSignInLink } from "../../../auth/GoogleSignInLink";
import styles from "./registration.module.css";

type Providers = { google: boolean; facebook: boolean };
type Problem = NonNullable<ReturnType<typeof registrationProblem>>;
type Verification = NonNullable<ReturnType<typeof verificationProblem>>;
const focusTarget = {
  firstNameError: "firstName", lastNameError: "lastName", emailError: "email", phoneError: "phone",
  memberIdError: "username", passwordError: "password", acceptError: "legalAccepted"
} satisfies Record<Problem, string>;

export default function RegisterForm({ google, facebook }: Providers): JSX.Element {
  const signIn = useIdentityCopy();
  const [blocked, setBlocked] = useState(false);
  const [verification, setVerification] = useState<Verification | null>(null);
  const copy = blocked ? null : readRegistration(registration);
  // Never recover a previous draft or its consent by swapping the resource back.
  if (!copy && !blocked) setBlocked(true);

  return (
    <PageShell>
      <section className={styles.shell}>
        <SectionHeader title={copy?.title ?? registrationRecovery.title} subtitle={verification ? undefined : copy?.subtitle} />
        <Card variant="action" className={styles.panel}>
          {verification ? (signIn.copy ? (
            <div className="stack">
              <Banner tone={verification === "verifyEmail" ? "info" : "error"}>{signIn.copy[verification]}</Banner>
              <div className={styles.actions}>
                <LinkButton href="/auth/login">{signIn.copy.signIn}</LinkButton>
              </div>
            </div>
          ) : <IdentityRecovery />) : copy ? (
            <>
              {(google || facebook) && (signIn.copy ? (
                <div className={styles.providers} onClickCapture={signIn.guard} onAuxClickCapture={signIn.guard}
                  onContextMenuCapture={signIn.guard}>
                  {google && <GoogleSignInLink label={signIn.copy.google} />}
                  {facebook && <FacebookSignInLink label={signIn.copy.facebook} />}
                </div>
              ) : <IdentityRecovery />)}
              <RegistrationFields copy={copy} block={() => setBlocked(true)} onVerification={setVerification} />
            </>
          ) : (
            <>
              <Banner tone="error">{registrationRecovery.webDetails}</Banner>
              <div className={styles.actions}>
                <Button type="button" onClick={() => window.location.reload()}>{registrationRecovery.reload}</Button>
                <LinkButton href="/auth/login" variant="ghost">{registrationRecovery.signIn}</LinkButton>
              </div>
            </>
          )}
        </Card>
        {copy && (
          <div className={styles.help}>
            <span id="new-tab">{copy.newTab}</span>
            <div className={styles.links}>
              <Link href="/faq" target="_blank" rel="noopener" aria-describedby="new-tab">{copy.faq}</Link>
              <Link href="/help" target="_blank" rel="noopener" aria-describedby="new-tab">{copy.help}</Link>
            </div>
          </div>
        )}
        <AnalyticsConsentBanner inline />
      </section>
    </PageShell>
  );
}

function RegistrationFields({ copy, block, onVerification }: {
  copy: typeof registration; block: () => void; onVerification: (result: Verification) => void;
}): JSX.Element {
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [failure, setFailure] = useState<ReturnType<typeof registrationFailure> | null>(null);

  useEffect(() => {
    trackEvent("signup_started", { surface: "web", source: "register_page" });
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (!readRegistration(registration)) return block();
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (key: string) => String(data.get(key) ?? "").trim();
    const draft = {
      firstName: field("firstName"), lastName: field("lastName"), email: field("email"),
      username: field("username"), phone: field("phone"), password: String(data.get("password") ?? ""),
      legalAccepted: accepted && data.has("legalAccepted")
    };
    const issue = registrationProblem(draft);
    setProblem(issue);
    setFailure(null);
    if (issue) {
      const input = form.elements.namedItem(focusTarget[issue]);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }

    pending.current = true;
    setLoading(true);
    try {
      await register({
        username: draft.username.toLowerCase(),
        email: draft.email,
        password: draft.password,
        firstName: draft.firstName,
        lastName: draft.lastName || undefined,
        phone: draft.phone || undefined,
        acceptedTermsVersion: CURRENT_LEGAL_VERSIONS.terms,
        acceptedPrivacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy,
        acceptedLegalAt: new Date().toISOString(),
        acceptanceSource: "web"
      });
      onVerification("verifyEmail");
    } catch (error) {
      const notice = error instanceof ApiRequestError && verificationProblem(error.statusCode, error.code);
      if (notice) return onVerification(notice);
      setFailure(error instanceof ApiRequestError
        ? registrationFailure(error.statusCode, error.code)
        : registrationFailure());
    } finally {
      pending.current = false;
      setLoading(false);
      setAccepted(false);
      const secret = form.elements.namedItem("password");
      if (secret instanceof HTMLInputElement) secret.value = "";
    }
  }

  const error = (key: Problem) => problem === key ? copy[key] : undefined;
  return (
    <form method="post" className={styles.form} onSubmit={onSubmit} noValidate>
      <div className={styles.fields} onChange={() => setProblem(null)}>
        <Field label={copy.firstName} error={error("firstNameError")}>
          <TextInput name="firstName" autoComplete="given-name" required disabled={loading} />
        </Field>
        <Field label={copy.lastName} error={error("lastNameError")}>
          <TextInput name="lastName" autoComplete="family-name" disabled={loading} />
        </Field>
        <Field label={copy.email} error={error("emailError")}>
          <TextInput name="email" type="email" autoComplete="email" required disabled={loading} />
        </Field>
        <Field label={copy.phone} error={error("phoneError")}>
          <TextInput name="phone" type="tel" autoComplete="tel" disabled={loading} />
        </Field>
        <Field label={copy.memberId} hint={copy.memberIdHint} error={error("memberIdError")}>
          <TextInput name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required disabled={loading} />
        </Field>
        <Field label={copy.password} hint={copy.passwordHint} error={error("passwordError")}>
          <TextInput name="password" type="password" minLength={8} autoComplete="new-password" required disabled={loading} />
        </Field>
      </div>
      <div className={styles.policy}>
        <div id="policy-links" className={styles.links}>
          <Link href="/terms" target="_blank" rel="noopener" aria-describedby="new-tab">{copy.terms}</Link>
          <Link href="/privacy-policy" target="_blank" rel="noopener" aria-describedby="new-tab">{copy.privacy}</Link>
        </div>
        <label className={styles.acceptance}>
          <CheckboxInput
            name="legalAccepted" checked={accepted} autoComplete="off" disabled={loading} required
            aria-describedby={problem === "acceptError" ? "policy-links acceptance-error" : "policy-links"}
            onChange={event => {
              setAccepted(event.target.checked);
              if (problem === "acceptError") setProblem(null);
            }}
          />
          <span>{copy.accept}</span>
        </label>
        {problem === "acceptError" && <span className="field-error" role="alert" id="acceptance-error">{copy.acceptError}</span>}
      </div>
      {failure && <Banner tone="error">{copy[failure]}</Banner>}
      <div className={styles.actions}>
        <Button type="submit" disabled={loading || !accepted}>{loading ? copy.creating : copy.title}</Button>
        <LinkButton href="/auth/login" variant="ghost">{copy.signInInstead}</LinkButton>
      </div>
    </form>
  );
}
