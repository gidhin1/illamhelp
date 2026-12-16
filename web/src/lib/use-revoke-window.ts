import { revokeRemainingMs } from "@illamhelp/shared-types";
import { useCallback, useEffect, useState } from "react";

import type { JobRecord } from "./api";

type RevokeWindow = Pick<JobRecord, "assignmentRevokeUntil" | "acceptedApplicationId" | "serverNow">;

// Count only elapsed time on this device. Never compare the server deadline to the device's date.
export function useRevokeWindow() {
  const [windowState, setWindowState] = useState<{ startedAt: number; remainingMs: number }>();
  const sync = useCallback((job: RevokeWindow, startedAt: number) => {
    const remainingMs = job.acceptedApplicationId ? revokeRemainingMs(job, performance.now() - startedAt) : 0;
    setWindowState(remainingMs ? { startedAt, remainingMs } : undefined);
  }, []);

  useEffect(() => {
    if (!windowState) return;
    const timer = window.setTimeout(() => setWindowState(undefined), windowState.remainingMs);
    return () => window.clearTimeout(timer);
  }, [windowState]);

  return { sync, remainingMs: windowState?.remainingMs ?? 0, requestedAt: windowState?.startedAt ?? 0 };
}
