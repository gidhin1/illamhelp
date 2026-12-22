"use client";

/* eslint-disable @next/next/no-html-link-for-pages -- OAuth routes require top-level browser navigation. */

import { identity } from "@illamhelp/shared-types/messages/identity";
import { formatUiError } from "@illamhelp/shared-types";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { PageShell } from "@/components/PageShell";
import { useSession } from "@/components/session/SessionProvider";
import { SectionHeader } from "@illamhelp/ui-web/section-header";
import { login } from "@/lib/api";

import styles from "../auth-flow.module.css";
import { FacebookSignInLink } from "../FacebookSignInLink";
import { GoogleSignInLink } from "../GoogleSignInLink";

export default function LoginForm({ hosted, google, facebook, reset, retry, returnTo }: {
  hosted: boolean;
  google: boolean;
  facebook: boolean;
  reset: boolean;
  retry: boolean;
  returnTo: "/jobs/discover" | "/delete-account";
}): JSX.Element {
  const query = returnTo === "/delete-account" ? "?next=%2Fdelete-account" : "";
  const router = useRouter();
  const { applyAuthSession, error: sessionError } = useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(retry ? identity.interrupted : null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      if (await applyAuthSession(() => login({ username, password }))) router.push(returnTo);
    } catch (requestError) {
      setError(formatUiError(requestError, identity.signInError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageShell>
      <section className="section">
        <div className={`container ${styles.container}`}>
          <SectionHeader
            title={identity.signIn}
            subtitle={google || facebook ? identity.choose : identity.instructions}
          />
          <div className="card stack login-card">
            {error || sessionError ? <div className="banner error" role="alert">{error ?? sessionError}</div> : null}
            {hosted ? (
              <div className="stack">
                <a className={`button ${styles.provider}`} href={`/auth/oidc/password${query}`}>{identity.withPassword}</a>
                {google ? <GoogleSignInLink query={query} /> : null}
                {facebook ? <FacebookSignInLink query={query} /> : null}
                <div className={styles.actions}>
                  {reset ? <a className={styles.help} href="/auth/oidc/reset">{identity.reset}</a> : null}
                  <Link prefetch={false} className={styles.help} href="/auth/register">{identity.hostedCreate}</Link>
                </div>
              </div>
            ) : <form className="stack" onSubmit={onSubmit}>
              <label className="field">
                <span className="field-label">{identity.username}</span>
                <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder={identity.username}
                  required
                  autoComplete="username"
                />
              </label>
              <label className="field">
                <span className="field-label">{identity.password}</span>
                <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={identity.passwordHint}
                  type="password"
                  required
                  autoComplete="current-password"
                />
              </label>
              <div className={styles.actions}>
                <button className="button" type="submit" disabled={loading}>
                  {loading ? identity.signingIn : identity.signIn}
                </button>
                <Link prefetch={false} href="/auth/register" className="button ghost">{identity.create}</Link>
              </div>
            </form>}
          </div>
          <div className="legal-link-row auth-legal-row">
            <Link prefetch={false} href="/privacy-policy">{identity.privacy}</Link>
            <Link prefetch={false} href="/terms">{identity.terms}</Link>
            <Link prefetch={false} href="/faq">{identity.faq}</Link>
            <Link prefetch={false} href="/help">{identity.help}</Link>
          </div>
        </div>
      </section>
    </PageShell>
  );
}
