"use client";

/* eslint-disable @next/next/no-html-link-for-pages -- OAuth routes require top-level browser navigation. */

import { identityRecovery } from "@illamhelp/shared-types/messages/identityRecovery";
import { signInFailure } from "@illamhelp/shared-types/sign-in";
import { SectionHeader } from "@illamhelp/ui-web/section-header";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { PageShell } from "@/components/PageShell";
import { IdentityRecovery, useIdentityCopy } from "@/components/session/IdentityRecovery";
import { useLoginCancellation, useSession } from "@/components/session/SessionProvider";
import { login } from "@/lib/api";

import styles from "../auth-flow.module.css";
import { FacebookSignInLink } from "../FacebookSignInLink";
import { GoogleSignInLink } from "../GoogleSignInLink";

type Failure = ReturnType<typeof signInFailure> | "missingUser" | "missingPassword" | "interrupted" | "verificationError";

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
  const cancelLogin = useLoginCancellation();
  const { copy, ready, guard } = useIdentityCopy();
  const direct = !!copy && !hosted;
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const active = useRef(true);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(retry ? "interrupted" : null);
  const error = failure ? copy?.[failure] : sessionError;

  useEffect(() => {
    active.current = direct;
    return () => {
      active.current = false;
      if (pending.current) cancelLogin?.();
    };
  }, [cancelLogin, direct]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!ready() || pending.current || hosted) return;
    const name = username.current?.value.trim();
    if (!name) {
      setFailure("missingUser");
      username.current?.focus();
      return;
    }
    const secret = password.current?.value;
    if (!secret) {
      setFailure("missingPassword");
      password.current?.focus();
      return;
    }
    pending.current = true;
    setLoading(true);
    setFailure(null);
    try {
      const accepted = await applyAuthSession(() => login({ username: name, password: secret }));
      if (!active.current || !ready()) return;
      if (accepted) return router.push(returnTo);
      setFailure("verificationError");
    } catch (cause) {
      if (!active.current || !ready()) return;
      setFailure(signInFailure(cause));
    } finally {
      if (active.current) {
        if (password.current) password.current.value = "";
        pending.current = false;
        setLoading(false);
      }
    }
  };

  return (
    <PageShell>
      <section className="section">
        <div className={`container ${styles.container}`}>
          <SectionHeader
            title={copy?.signIn ?? identityRecovery.title}
            subtitle={copy && (google || facebook ? copy.choose : copy.instructions)}
          />
          {!copy ? <div className="card stack login-card"><IdentityRecovery /></div> : (
            <>
              <div className="card stack login-card">
                {error ? <div className="banner error" id="sign-in-error" role="alert">{error}</div> : null}
                {hosted ? (
                  <div className="stack" onClickCapture={guard} onAuxClickCapture={guard} onContextMenuCapture={guard}>
                    <a className={`button ${styles.provider}`} href={`/auth/oidc/password${query}`}>{copy.withPassword}</a>
                    {google ? <GoogleSignInLink label={copy.google} query={query} /> : null}
                    {facebook ? <FacebookSignInLink label={copy.facebook} query={query} /> : null}
                    <div className={styles.actions}>
                      {reset ? <a className={styles.help} href="/auth/oidc/reset">{copy.reset}</a> : null}
                      <Link prefetch={false} className={styles.help} href="/auth/register">{copy.hostedCreate}</Link>
                    </div>
                  </div>
                ) : <form className="stack" noValidate onSubmit={onSubmit} onInputCapture={guard} aria-busy={loading}>
                  <label className="field">
                    <span className="field-label">{copy.username}</span>
                    <input
                      ref={username}
                      placeholder={copy.username}
                      required
                      autoComplete="username"
                      readOnly={loading}
                      aria-invalid={failure === "missingUser"}
                      aria-describedby={failure === "missingUser" ? "sign-in-error" : undefined}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">{copy.password}</span>
                    <input
                      ref={password}
                      placeholder={copy.passwordHint}
                      type="password"
                      required
                      autoComplete="current-password"
                      readOnly={loading}
                      aria-invalid={failure === "missingPassword"}
                      aria-describedby={failure === "missingPassword" ? "sign-in-error" : undefined}
                    />
                  </label>
                  <div className={styles.actions}>
                    <button className="button" type="submit" disabled={loading}>
                      {loading ? copy.signingIn : copy.signIn}
                    </button>
                    <Link prefetch={false} href="/auth/register" className="button ghost">{copy.create}</Link>
                  </div>
                </form>}
              </div>
              <div className="legal-link-row auth-legal-row">
                <Link prefetch={false} href="/privacy-policy">{copy.privacy}</Link>
                <Link prefetch={false} href="/terms">{copy.terms}</Link>
                <Link prefetch={false} href="/faq">{copy.faq}</Link>
                <Link prefetch={false} href="/help">{copy.help}</Link>
              </div>
            </>
          )}
        </div>
      </section>
    </PageShell>
  );
}
