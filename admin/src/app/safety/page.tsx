"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@illamhelp/ui-web/dialog";
import { staffSafety as copy } from "@illamhelp/shared-types/messages/staffSafety";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { PageShell } from "@/components/PageShell";
import { RequireAdminSession } from "@/components/session/RequireAdminSession";
import { useSession } from "@/components/session/SessionProvider";
import { Banner, Button, Card, Field, SelectInput, TextInput } from "@/components/ui/primitives";
import { BackToQueue, useReviewWorkspace } from "@/components/ui/ReviewWorkspace";
import { useStaffQueue, useStaffReadToken } from "@/components/ui/useStaffQueue";
import { VisibleRows } from "@/components/ui/VisibleRows";
import {
  assignSafetyCase, decideSafetyCase, formatDate, formatUiError, listSafetyCases, openSafetyCase,
  safetyDecisions, validResponder, type SafetyCase, type SafetyDecision, type SafetyDetails, type SafetyQueue
} from "@/lib/api";
import { staffWordingReady } from "@/lib/staff-wording";

const caseKey = (item: SafetyCase) => item.id;
const statusLabel = (item: SafetyCase) => item.status === "in_review" ? copy.inReview : copy[item.status];
const decisionLabel = (decision: SafetyDecision) =>
  decision === "insufficient_information" ? copy.insufficientInformation : copy[decision];

function CaseSummary({ item }: { item: SafetyCase }) {
  return (
    <div>
      <strong>{copy[item.reason]} · {copy[item.subjectType]}</strong>
      <p>{statusLabel(item)} · {formatDate(item.createdAt)}</p>
      <p className="admin-review-id">{copy.reference} <bdi dir="ltr">{item.id}</bdi></p>
    </div>
  );
}

function Assignment({ item, busy, assign }: { item: SafetyCase; busy: boolean; assign: (name: string) => void }) {
  const { user } = useSession();
  const [name, setName] = useState("");
  const responder = name.trim();
  const same = (value?: string | null) => value?.toLowerCase() === responder.toLowerCase();
  const enabled = !busy && validResponder(responder) && !!user && !same(user.publicUserId) && !same(item.assignee);

  return (
    <form className="stack" style={{ gap: "var(--spacing-sm)" }} onSubmit={event => {
      event.preventDefault();
      if (enabled) assign(responder);
    }}>
      <p>{copy.current} <bdi>{item.assignee ?? copy.unassigned}</bdi></p>
      <Field label={copy.responder}>
        <TextInput value={name} autoComplete="off" spellCheck={false} maxLength={120} required
          disabled={busy} onChange={event => setName(event.target.value)} />
      </Field>
      <Button type="submit" disabled={!enabled}>{copy.assign}</Button>
    </form>
  );
}

function PrivateReport({ item, details, decide }: {
  item: SafetyCase; details: SafetyDetails; decide: (decision: SafetyDecision) => void;
}) {
  const [decision, setDecision] = useState<SafetyDecision | undefined>();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <div className="stack" style={{ gap: "var(--spacing-sm)" }}>
        <p>{copy.subject} <bdi dir="ltr">{details.subjectId}</bdi></p>
        <h3>{copy.details}</h3>
        <p className="muted-text">{copy.private}</p>
        <blockquote className="admin-pending-item" dir="auto" style={{ whiteSpace: "pre-wrap", margin: 0 }}>
          {details.details ?? copy.noDetails}
        </blockquote>
      </div>
      <Field label={copy.decision}>
        <SelectInput value={decision ?? ""} onChange={event =>
          setDecision(safetyDecisions.find(value => value === event.target.value))}>
          <option value="">{copy.choose}</option>
          {safetyDecisions.map(value => <option key={value} value={value}>{decisionLabel(value)}</option>)}
        </SelectInput>
      </Field>
      <Button type="button" disabled={!decision} onClick={() => setConfirming(true)}>{copy.review}</Button>
      {decision && confirming ? (
        <Dialog open onClose={() => setConfirming(false)} titleId="safety-confirm-title">
          <h2 id="safety-confirm-title">{copy.confirmTitle}</h2>
          <p style={{ overflowWrap: "anywhere" }}>{copy.reference} <bdi dir="ltr">{item.id}</bdi></p>
          <strong>{decisionLabel(decision)}</strong>
          <p>{decision === "escalate" ? copy.escalateEffect : copy.closeEffect}</p>
          <div className="review-confirm-actions">
            <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>{staffTools.cancel}</Button>
            <Button type="button" onClick={() => decide(decision)}>{copy.confirm}</Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

type Operation = { responder: string } | { decision: SafetyDecision };
type Review = { item: SafetyCase; details?: SafetyDetails };

function ReportQueue({ mode, onSwitch }: { mode: SafetyQueue; onSwitch: (next: SafetyQueue) => void }) {
  const { accessToken, reviewAccess } = useSession();
  const readToken = useStaffReadToken(accessToken);
  const load = useCallback((cursor?: string) => listSafetyCases(mode, readToken(), cursor), [mode, readToken]);
  const queue = useStaffQueue(load, "", caseKey);
  const workspace = useReviewWorkspace("safety-queue", "safety-review");
  const [review, setReview] = useState<Review | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const selected = useRef<{ item: SafetyCase } | null>(null);
  const blocked = saving || queue.loading || queue.loadingMore || !!queue.error;
  const lead = mode === "assignment";
  const other = lead ? "mine" : "assignment";

  function close() {
    selected.current = null;
    setReview(null);
    workspace.close();
  }

  // A hidden tab, changed duty, operator or queue must discard any open text
  // and invalidate a pending read, even if its response arrives after return.
  useEffect(() => {
    function hide() {
      if (document.hidden) {
        selected.current = null;
        setReview(null);
      }
    }
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      selected.current = null;
    };
  }, []);

  async function open(item: SafetyCase, trigger: HTMLButtonElement) {
    if (lead || !reviewAccess?.safety || !accessToken || !staffWordingReady() ||
        blocked || writing.current || selected.current) return;
    const request = { item };
    selected.current = request;
    setNotice(null);
    setReview({ item });
    workspace.show(trigger);
    try {
      const details = await openSafetyCase(item, accessToken);
      if (selected.current !== request) return;
      if (!staffWordingReady()) return close();
      setReview({ item, details });
    } catch (error) {
      if (selected.current !== request) return;
      close();
      setNotice({ tone: "error", message: formatUiError(error, copy.openError) });
      queue.refresh();
    }
  }

  async function save(item: SafetyCase, operation: Operation) {
    if (!accessToken || blocked || writing.current || !staffWordingReady()) return;
    const assigning = "responder" in operation;
    if (assigning ? !lead || !reviewAccess?.safetyLead :
        lead || !reviewAccess?.safety || selected.current?.item !== item || !review?.details) return;
    writing.current = true;
    setSaving(true);
    setNotice(null);
    close();
    try {
      if (assigning) {
        await assignSafetyCase(item, operation.responder, accessToken);
        setNotice({ tone: "success", message: copy.assigned });
      } else {
        await decideSafetyCase(item, operation.decision, accessToken);
        setNotice({ tone: "success", message: operation.decision === "escalate" ? copy.escalateSuccess : copy.closed });
      }
    } catch (error) {
      setNotice({ tone: "error", message: formatUiError(error, assigning ? copy.assignError : copy.decisionError) });
    } finally {
      writing.current = false;
      setSaving(false);
      queue.refresh();
    }
  }

  return (
    <div className="admin-workbench-shell stack">
      <div className="section-actions">
        <h1 className="display-title">{copy.title}</h1>
        {reviewAccess?.safety && reviewAccess.safetyLead ? (
          <Button type="button" variant="secondary" disabled={saving}
            onClick={() => { if (!writing.current) onSwitch(other); }}>{copy[other]}</Button>
        ) : null}
      </div>
      <Card as="section" variant="review" className="stack">
        <div hidden={!!review}>
          <div className="stack">
            <div className="section-actions">
              <h2 id="safety-queue" tabIndex={-1}>{copy[mode]}</h2>
              <Button type="button" variant="secondary" disabled={saving || queue.loading}
                onClick={() => { setNotice(null); queue.refresh(); }}>{copy.refresh}</Button>
            </div>
            <p className="muted-text">{lead ? copy.assignmentHint : copy.mineHint}</p>
            {notice ? <Banner tone={notice.tone}>{notice.message}</Banner> : null}
            {queue.error ? <Banner tone="error">{queue.error}</Banner> : null}
            {saving || queue.loading ? <p role="status">{saving ? copy.saving : copy.loading}</p> : null}
            {!queue.loading && !queue.error && !queue.items.length && !queue.nextCursor ?
              <p role="status">{lead ? copy.empty : copy.emptyMine}</p> : null}
            <VisibleRows rows={queue.items} label={copy.filter} hint={copy.filterHint}
              fields={item => [item.id, copy[item.subjectType], copy[item.reason], statusLabel(item)]}>
              {rows => rows.map(item => (
                <article className="admin-pending-item" key={item.revision} data-testid={`safety-case-${item.id}`}>
                  <div className="grid two" style={{ alignItems: "center" }}>
                    <CaseSummary item={item} />
                    {lead ? (
                      <Assignment item={item} busy={blocked} assign={responder => void save(item, { responder })} />
                    ) : (
                      <Button type="button" disabled={blocked || !!review}
                        onClick={event => void open(item, event.currentTarget)}>{copy.open}</Button>
                    )}
                  </div>
                </article>
              ))}
            </VisibleRows>
            {queue.nextCursor ? (
              <Button type="button" variant="secondary" disabled={saving || queue.loadingMore} onClick={queue.loadMore}>
                {queue.loadingMore ? copy.loading : copy.more}
              </Button>
            ) : null}
          </div>
        </div>
        {review && (
          <>
            <div className="section-actions">
              <h2 id="safety-review" tabIndex={-1}>{copy.mine}</h2>
              <BackToQueue onClick={close} />
            </div>
            <CaseSummary item={review.item} />
            {review.details ? (
              <PrivateReport item={review.item} details={review.details}
                decide={decision => void save(review.item, { decision })} />
            ) : <p role="status">{copy.opening}</p>}
          </>
        )}
      </Card>
    </div>
  );
}

function SafetyWorkspace() {
  const { reviewAccess } = useSession();
  const [mode, setMode] = useState<SafetyQueue>(reviewAccess?.safety ? "mine" : "assignment");
  return <ReportQueue key={mode} mode={mode} onSwitch={setMode} />;
}

export default function SafetyPage() {
  return (
    <PageShell>
      <RequireAdminSession review="safety">
        <SafetyWorkspace />
      </RequireAdminSession>
    </PageShell>
  );
}
