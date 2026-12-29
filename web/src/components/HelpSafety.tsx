"use client";

import { needsPageRestart, SAFETY_COPY, type SafetyReportPage } from "@illamhelp/shared-types";
import { Dialog } from "@illamhelp/ui-web/dialog";
import { useEffect, useId, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { Banner, Button, Card, StatusLabel } from "@/components/ui/primitives";
import { ApiRequestError, formatDate, listSafetyReports } from "@/lib/api";
import { LoginChanged, SafetyDialog, useSafetyLogin } from "./SafetyActions";

type SafetySession = { token: string; login: string | null };

function historyError(cause: unknown, cursor: string | null) {
  const status = cause instanceof ApiRequestError ? cause.statusCode : null;
  if (needsPageRestart(cause) || (cursor && status === 400)) {
    return { message: "This page has expired. Open the latest reports to start again.", restart: true };
  }
  const message = status === 429 ? "Too many attempts. Wait a few minutes and try again."
    : status === 401 ? "Sign in again to see your reports."
    : "We couldn’t load your reports. Try again.";
  return { message, restart: false };
}

function ReportHistory({ token, login, onClose }: SafetySession & { onClose: () => void }) {
  const titleId = useId();
  const { checkLogin, changedLogin } = useSafetyLogin(token, login);
  const [request, setRequest] = useState<{ cursor: string | null }>({ cursor: null });
  const [page, setPage] = useState<SafetyReportPage | null>(null);
  const [error, setError] = useState<ReturnType<typeof historyError> | null>(null);

  function load(cursor: string | null) {
    setError(null);
    setPage(null);
    setRequest({ cursor });
  }

  useEffect(() => {
    if (changedLogin || !checkLogin()) return;
    const controller = new AbortController();
    void listSafetyReports(token, login, request.cursor, controller.signal).then(result => {
      if (controller.signal.aborted || !checkLogin()) return;
      setError(null);
      setPage(result);
    }).catch(cause => {
      if (controller.signal.aborted || !checkLogin()) return;
      setPage(null);
      setError(historyError(cause, request.cursor));
    });
    return () => controller.abort();
  }, [token, login, request, checkLogin, changedLogin]);

  return <Dialog open titleId={titleId} onClose={onClose}>
    <h2 id={titleId}>{changedLogin ? "Sign-in changed" : "My reports"}</h2>
    {changedLogin ? <LoginChanged /> : <>
      <div className="stack safety-dialog-body">
        <p className="muted-text">{SAFETY_COPY.historyHint}</p>
        {error ? <Banner tone="error">{error.message}</Banner>
          : !page ? <p role="status">Loading reports…</p>
          : page.items.length === 0 ? <p role="status">No reports yet.</p>
          : <dl className="legal-details" aria-label="Case references and status" aria-live="polite">
            {page.items.map(item => <div key={item.id} className="card-list-row">
              <dt>{SAFETY_COPY.submitted} <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time></dt>
              <dd>{item.id}</dd>
              <dd><StatusLabel>{SAFETY_COPY.status[item.status]}</StatusLabel></dd>
            </div>)}
          </dl>}
      </div>
      <div className="people-card-actions">
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
        {((request.cursor && (page || error)) || error?.restart) &&
          <Button type="button" variant="secondary" onClick={() => load(null)}>Latest reports</Button>}
        {error && !error.restart && <Button type="button" onClick={() => load(request.cursor)}>Retry</Button>}
        {page?.nextCursor && <Button type="button" onClick={() => load(page.nextCursor)}>Older reports</Button>}
      </div>
    </>}
  </Dialog>;
}

function HelpSafetyActions(session: SafetySession) {
  const [mode, setMode] = useState<"report" | "history" | null>(null);
  const close = () => setMode(null);
  return <Card as="section" variant="summary" className="help-safety" aria-labelledby="help-safety-heading">
    <div>
      <h2 id="help-safety-heading">Safety reports</h2>
      <p className="muted-text">Use a saved ID to report a blocked member or a removed item.</p>
    </div>
    <div className="legal-search-actions">
      <Button type="button" aria-haspopup="dialog" onClick={() => setMode("report")}>Report a concern</Button>
      <Button type="button" aria-haspopup="dialog" variant="secondary" onClick={() => setMode("history")}>My reports</Button>
    </div>
    {mode === "report" && <SafetyDialog {...session} onClose={close} />}
    {mode === "history" && <ReportHistory {...session} onClose={close} />}
  </Card>;
}

export function HelpSafety() {
  const { user, accessToken, hostedLogin, loading } = useSession();
  if (loading || !user || !accessToken) return null;
  return <HelpSafetyActions key={JSON.stringify([user.userId, user.publicUserId, hostedLogin])}
    token={accessToken} login={hostedLogin} />;
}
