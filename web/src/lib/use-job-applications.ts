import { appendApplicants, needsPageRestart, type ApplicantPage } from "@illamhelp/shared-types";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiRequestError, listJobApplications, type JobApplicationRecord } from "./api";

// The detail page is keyed by job and viewer. Rechecking either starts a new snapshot.
export function useJobApplications(jobId: string, accessToken: string | null) {
  const [page, setPage] = useState<ApplicantPage<JobApplicationRecord> | null>(null);
  const [shortlistedOnly, setShortlistedOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  useEffect(() => cancel, [accessToken, jobId, cancel]);

  const reset = useCallback(() => {
    cancel();
    setPage(null);
    setError(null);
    setLoading(false);
  }, [cancel]);

  const load = useCallback(async (cursor?: string, shortlist = false) => {
    if (!accessToken || (cursor && pending.current)) return;
    if (!cursor) {
      reset();
      setShortlistedOnly(shortlist);
    }
    const controller = new AbortController();
    pending.current = controller;
    setError(null);
    setLoading(true);
    try {
      const result = await listJobApplications(jobId, accessToken, cursor, controller.signal, shortlist);
      if (controller.signal.aborted) return;
      setPage(previous => cursor && previous
        ? { ...result, items: appendApplicants(previous.items, result) }
        : result);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (needsPageRestart(failure) ||
          (failure instanceof ApiRequestError && [401, 403, 404].includes(failure.statusCode))) {
        setPage(null);
        setError("This list is no longer available. Refresh to check for updates.");
      } else {
        setError(cursor ? "Couldn’t load more applicants. Try again." : "Couldn’t load application details.");
      }
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, [accessToken, jobId, reset]);

  // A filtered cursor is bound to the original membership. Never reuse it after removal.
  function record(application: JobApplicationRecord) {
    if (shortlistedOnly && application.status !== "shortlisted") return load(undefined, true);
    setPage(previous => {
      if (!previous) return previous;
      const known = previous.items.some(item => item.id === application.id);
      return known
        ? { ...previous, items: previous.items.map(item => item.id === application.id ? application : item) }
        : { ...previous, items: [application, ...previous.items], total: previous.total + 1 };
    });
  }

  return { page, error, loading, shortlistedOnly, load, reset, record };
}
