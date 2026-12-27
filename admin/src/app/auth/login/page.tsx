"use client";

import { identity } from "@illamhelp/shared-types/messages/identity";
import { staff } from "@illamhelp/shared-types/messages/staff";
import { formatUiError } from "@illamhelp/shared-types";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";

import { PageShell } from "@/components/PageShell";
import { useSession } from "@/components/session/SessionProvider";
import {
  Banner,
  Button,
  Card,
  Field,
  SectionHeader,
  TextInput
} from "@/components/ui/primitives";
import { login } from "@/lib/api";

export default function AdminLoginPage(): React.JSX.Element {
  const router = useRouter();
  const { applyAuthSession, hasAdminAccess, loading, user } = useSession();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (!loading && user && hasAdminAccess) {
      router.replace("/");
    }
  }, [hasAdminAccess, loading, router, user]);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending.current) return;
    const attempt = new AbortController();
    pending.current = attempt;
    setSubmitting(true);
    setError(null);
    try {
      // Still receive an abandoned exchange so the provider can revoke its credential.
      if (await applyAuthSession(() => login({ username, password, otp }), attempt.signal)) router.replace("/");
    } catch (requestError) {
      if (!attempt.signal.aborted) setError(formatUiError(requestError, identity.signInError));
    } finally {
      pending.current = null;
      if (!attempt.signal.aborted) setSubmitting(false);
    }
  }

  return (
    <PageShell>
      <section className="section">
        <div className="container" style={{ maxWidth: "640px" }}>
          <SectionHeader
            eyebrow={staff.area}
            title={identity.signIn}
            subtitle={staff.instructions}
          />
          <Card className="stack">
            <form onSubmit={onSubmit} className="stack">
              <Field label={identity.username}>
                <TextInput
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
              </Field>
              <Field label={identity.password}>
                <TextInput
                  required
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              <Field label={staff.authenticator}>
                <TextInput required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
                  maxLength={6} placeholder={staff.codeHint} value={otp} onChange={event => setOtp(event.target.value)} />
              </Field>
              <Button type="submit" disabled={submitting}>
                {submitting ? identity.signingIn : identity.signIn}
              </Button>
            </form>
            {error ? <Banner tone="error">{error}</Banner> : null}
          </Card>
        </div>
      </section>
    </PageShell>
  );
}
