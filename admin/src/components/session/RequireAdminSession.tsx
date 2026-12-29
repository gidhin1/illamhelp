"use client";

import { useState, type SyntheticEvent } from "react";
import { staffToolsRecovery } from "@illamhelp/shared-types/messages/staffToolsRecovery";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffWordingReady } from "@/lib/staff-wording";
import { LinkButton } from "@/components/ui/LinkButton";

import { Button, Card } from "@/components/ui/primitives";

import { useSession } from "./SessionProvider";
import { accessFeedback, readStaffCopy, StaffRecovery } from "./staff-copy";

function StaffWorkspace({ children, signOut }: { children: React.JSX.Element; signOut: () => void }) {
  const [blocked, setBlocked] = useState(false);
  if (blocked || !staffWordingReady()) {
    return (
      <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
        <h1>{staffToolsRecovery.title}</h1>
        <p role="alert">{staffToolsRecovery.details}</p>
        <div className="section-actions">
          <Button type="button" onClick={() => window.location.reload()}>{staffToolsRecovery.reload}</Button>
          <Button type="button" variant="secondary" onClick={signOut}>{staffToolsRecovery.signOut}</Button>
        </div>
      </Card>
    );
  }

  // Dialog events bubble through React even when the dialog uses a portal.
  // Unmount the entire review, including any confirmation and private drafts.
  function checkWording(event: SyntheticEvent) {
    if (staffWordingReady()) return;
    event.preventDefault();
    event.stopPropagation();
    setBlocked(true);
  }
  return <div style={{ display: "contents" }} onClickCapture={checkWording}
    onSubmitCapture={checkWording}>{children}</div>;
}

export function RequireAdminSession({ children, review }: {
  children: React.JSX.Element;
  review?: "moderation" | "verification" | "safety";
}): React.JSX.Element {
  const { loginId, loading, user, error, hasAdminAccess, reviewAccess, refreshUser, signOut } = useSession();

  // A wording problem must not restart a verified review. A new operator or role must.
  if (!loading && user && hasAdminAccess) {
    const workspace = JSON.stringify([loginId, user.userId, [...user.roles].sort(), reviewAccess]);
    const permitted = !review || reviewAccess?.[review] ||
      (review === "verification" && reviewAccess?.assignment) || (review === "safety" && reviewAccess?.safetyLead);
    return <StaffWorkspace key={workspace} signOut={signOut}>
      {permitted ? children : (
        <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
          <h1>{staffTools.staffAccess}</h1>
          <LinkButton href="/">{staffTools.dashboard}</LinkButton>
        </Card>
      )}
    </StaffWorkspace>;
  }

  const copy = readStaffCopy();
  if (!copy) return <StaffRecovery signOut={loginId ? signOut : undefined} />;
  const { access, shared } = copy;
  if (loading) {
    return (
      <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
        <h1>{access.checking}</h1>
      </Card>
    );
  }

  if (!user && loginId && error) {
    return (
      <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
        <h1>{access.unavailable}</h1>
        <p className="muted-text" role="status">{accessFeedback(copy, error)}</p>
        <div className="section-actions">
          <Button type="button" onClick={() => void refreshUser()}>{access.retry}</Button>
          <Button type="button" variant="secondary" onClick={signOut}>{access.signOut}</Button>
        </div>
      </Card>
    );
  }

  if (!user) {
    return (
      <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
        <h1>{access.required}</h1>
        <p className="muted-text">{access.requiredDetails}</p>
        {error ? <p className="field-error" role="alert">{accessFeedback(copy, error)}</p> : null}
        <LinkButton href="/auth/login">{shared.signIn}</LinkButton>
      </Card>
    );
  }

  return (
    <Card className="stack" style={{ margin: "var(--spacing-xl)" }}>
      <h1>{access.adminRequired}</h1>
      <p className="muted-text">{access.adminDetails}</p>
      <div className="section-actions">
        <Button onClick={signOut}>{access.signOut}</Button>
        <LinkButton href="/auth/login" variant="ghost">{access.anotherAccount}</LinkButton>
      </div>
    </Card>
  );
}
