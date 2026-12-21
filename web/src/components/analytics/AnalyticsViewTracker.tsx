"use client";

import { useEffect } from "react";

import type { AnalyticsEventName, AnalyticsParamsByEvent } from "@illamhelp/shared-types";

import { captureAnalytics } from "@/lib/analytics";

export function AnalyticsViewTracker<TName extends AnalyticsEventName>({
  event,
  params
}: {
  event: TName;
  params: AnalyticsParamsByEvent[TName];
}): null {
  const paramsKey = JSON.stringify(params);

  useEffect(() => {
    const trackEvent = captureAnalytics();
    const timeout = window.setTimeout(() => {
      const stableParams = JSON.parse(paramsKey) as AnalyticsParamsByEvent[TName];
      trackEvent(event, stableParams);
    }, 1_000);
    return () => window.clearTimeout(timeout);
  }, [event, paramsKey]);

  return null;
}
