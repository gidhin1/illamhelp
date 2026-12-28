"use client";

import { identityRecovery } from "@illamhelp/shared-types/messages/identityRecovery";
import { LinkButton } from "@/components/ui/LinkButton";
import { Card } from "@/components/ui/primitives";
import { IdentityRecovery, useIdentityCopy } from "./IdentityRecovery";
import { useSession } from "./SessionProvider";

export function RequireSession({
  children
}: {
  children: JSX.Element;
}): JSX.Element {
  const { loading, user, error } = useSession();
  const { copy, guard } = useIdentityCopy();

  if (!loading && user) return children;

  if (!copy) {
    return (
      <Card className="stack">
        <h2>{identityRecovery.title}</h2>
        <IdentityRecovery />
      </Card>
    );
  }

  if (loading) return <Card className="stack"><h2>{copy.checking}</h2></Card>;

  return (
    <Card className="stack">
      <h2>{copy.requiredTitle}</h2>
      <p className="muted-text">{copy.requiredDetails}</p>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }} onClickCapture={guard} onAuxClickCapture={guard}>
        <LinkButton href="/auth/login">{copy.signIn}</LinkButton>
        <LinkButton href="/auth/register" variant="ghost">{copy.create}</LinkButton>
      </div>
    </Card>
  );
}
