"use client";

import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery, readIdentity } from "@illamhelp/shared-types/messages/identityRecovery";
import { useState, type SyntheticEvent } from "react";
import { useSession } from "./SessionProvider";

export function useIdentityCopy() {
  const [blocked, setBlocked] = useState(false);
  const copy = blocked ? null : readIdentity(identity);
  // Restoring a resource in this tab must never revive an old password form.
  if (!copy && !blocked) setBlocked(true);

  function ready() {
    if (copy && readIdentity(identity)) return true;
    setBlocked(true);
    return false;
  }

  function guard(event: SyntheticEvent) {
    if (!ready()) event.preventDefault();
  }

  return { copy, ready, guard };
}

export function IdentityRecovery() {
  const { accessToken, signOut } = useSession();
  return (
    <>
      <div className="banner error" role="alert">{identityRecovery.webDetails}</div>
      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
        <button type="button" className="button" onClick={() => window.location.reload()}>{identityRecovery.reload}</button>
        {accessToken && <button type="button" className="button ghost" onClick={signOut}>{identityRecovery.signOut}</button>}
      </div>
    </>
  );
}
