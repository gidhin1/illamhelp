"use client";

import { useCallback, useRef, useState } from "react";
import { mustRecheckMutation } from "@illamhelp/shared-types";
import { staffVerification as copy } from "@illamhelp/shared-types/messages/staffVerification";
import { useSession } from "@/components/session/SessionProvider";
import { Banner, Button, Card, Field, TextInput } from "@/components/ui/primitives";
import { useStaffQueue, useStaffReadToken } from "@/components/ui/useStaffQueue";
import { VisibleRows } from "@/components/ui/VisibleRows";
import { assignVerifier, formatDate, formatUiError, listAssignments, type VerificationAssignment } from "@/lib/api";
import { staffWordingReady } from "@/lib/staff-wording";

const caseKey = (item: VerificationAssignment) => item.id;

function AssignmentRow({ item, busy, submit }: {
  item: VerificationAssignment;
  busy: boolean;
  submit: (verifier: string) => void;
}) {
  const { user } = useSession();
  const [name, setName] = useState("");
  const verifier = name.trim();
  const same = (username?: string | null) => username?.toLowerCase() === verifier.toLowerCase();
  const canAssign = !busy && verifier && !same(user?.publicUserId) && !same(item.assignedVerifier);

  return (
    <form className="admin-pending-item" aria-labelledby={`assignment-${item.id}`} onSubmit={event => {
      event.preventDefault();
      if (canAssign) submit(verifier);
    }}>
      <div className="grid two" style={{ alignItems: "end" }}>
        <div>
          <strong id={`assignment-${item.id}`}>{copy.request} <bdi dir="ltr">{item.id}</bdi></strong>
          <p className="muted-text">{formatDate(item.createdAt)}</p>
          <p>{copy.assignCurrent} <bdi>{item.assignedVerifier ?? copy.assignNone}</bdi></p>
        </div>
        <div className="stack" style={{ gap: "var(--spacing-sm)" }}>
          <Field label={copy.assignVerifier}>
            <TextInput data-testid={`assignment-verifier-${item.id}`} autoComplete="off" spellCheck={false}
              maxLength={120} required disabled={busy} value={name} onChange={event => setName(event.target.value)} />
          </Field>
          <Button type="submit" disabled={!canAssign} data-testid={`assignment-submit-${item.id}`}>
            {copy.assignSubmit}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function AssignmentPanel({ standalone, onChange }: { standalone: boolean; onChange: () => void }) {
  const { accessToken, reviewAccess } = useSession();
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const readToken = useStaffReadToken(accessToken);
  const load = useCallback((cursor?: string) => listAssignments(readToken(), cursor), [readToken]);
  const queue = useStaffQueue(load, "", caseKey);
  const Heading = standalone ? "h1" : "h2";

  async function assign(item: VerificationAssignment, verifier: string) {
    if (!accessToken || !reviewAccess?.assignment || !staffWordingReady() || writing.current ||
        queue.loading || queue.loadingMore || queue.error) return;
    writing.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await assignVerifier(item.id, verifier, item.revision, accessToken);
      setNotice({ tone: "success", message: copy.assignSuccess });
      queue.refresh();
      onChange();
    } catch (error) {
      setNotice({ tone: "error", message: formatUiError(error, copy.assignUnconfirmed) });
      if (mustRecheckMutation(error)) {
        queue.refresh();
        onChange();
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="admin-workbench-shell">
      <Card as="section" aria-labelledby="assignment-title" className="stack" variant="review">
        <div className="section-actions">
          <Heading id="assignment-title" tabIndex={-1}>{copy.assignTitle}</Heading>
          <Button type="button" variant="secondary" disabled={busy || queue.loading} onClick={() => {
            setNotice(null);
            queue.refresh();
          }}>{copy.assignRefresh}</Button>
        </div>
        <p className="muted-text">{copy.assignHint}</p>
        {notice ? <Banner tone={notice.tone}>{notice.message}</Banner> : null}
        {queue.error ? <Banner tone="error">{queue.error}</Banner> : null}
        {queue.loading ? <p role="status">{copy.loading}</p> : null}
        {!queue.loading && !queue.error && !queue.items.length ? <p role="status">{copy.assignEmpty}</p> : null}
        <VisibleRows rows={queue.items} label={copy.assignSearch} hint={copy.assignSearchHint}
          fields={item => [item.id, item.assignedVerifier ?? ""]}>
          {rows => rows.map(item => (
            <AssignmentRow key={item.revision} item={item} busy={busy || !!queue.error || !!queue.loadingMore}
              submit={verifier => void assign(item, verifier)} />
          ))}
        </VisibleRows>
        {queue.nextCursor ? (
          <Button type="button" variant="secondary" disabled={busy || queue.loadingMore} onClick={queue.loadMore}>
            {queue.loadingMore ? copy.loadingMore : copy.assignMore}
          </Button>
        ) : null}
      </Card>
    </div>
  );
}
