"use client";

import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { useSession } from "@/components/session/SessionProvider";

import {
  analyticsPreferenceStatus,
  analyticsSaveWarning,
  readAnalyticsConsent,
  setAnalyticsConsent,
  subscribeAnalyticsConsent
} from "@/lib/analytics";

export function AnalyticsConsentBanner({ inline = false }: { inline?: boolean }): JSX.Element | null {
  const pathname = usePathname();
  const { user } = useSession();
  const isInlinePage = (pathname === "/" && !user) || pathname === "/auth/onboarding" || pathname === "/auth/register";
  const status = useSyncExternalStore(subscribeAnalyticsConsent, analyticsPreferenceStatus, () => null);
  const [expanded, setExpanded] = useState(false);

  if (inline !== isInlinePage || (user && pathname === "/settings") || !status || status === "granted" || status === "denied") {
    return null;
  }

  if (status === "retry-withdrawal") {
    return (
      <aside className={inline ? "analytics-consent-banner analytics-consent-inline" : "analytics-consent-banner"}
        aria-label="Analytics privacy choice">
        <p role="alert">{analyticsSaveWarning}</p>
        <div className="analytics-consent-actions">
          <button type="button" className="button" onClick={() => setAnalyticsConsent({ analytics: "denied", ads: "denied" })}>
            Retry saving
          </button>
        </div>
      </aside>
    );
  }

  const current = readAnalyticsConsent();
  const save = (analytics: "granted" | "denied"): void => {
    setAnalyticsConsent({ analytics, ads: "denied" });
  };

  return (
    <aside
      className={inline ? "analytics-consent-banner analytics-consent-inline" : "analytics-consent-banner"}
      aria-label="Analytics privacy choice"
    >
      <div>
        <strong>Share app usage data?</strong>
        {status === "retry-grant" && <p role="alert">{analyticsSaveWarning}</p>}
        <p>
          Analytics are off by default. If you allow them, we measure app use without sending names, phone numbers, addresses, media links, or verification document details.
        </p>
        <p id="analytics-consent-detail" className="analytics-consent-detail" hidden={!expanded}>
          Analytics: {current.analytics}, ads {current.ads}. Ad storage stays off.
        </p>
      </div>
      <div className="analytics-consent-actions">
        <button type="button" className="button" onClick={() => save("granted")}>
          Allow analytics
        </button>
        <button type="button" className="button secondary" onClick={() => save("denied")}>
          Decline analytics
        </button>
        <button
          type="button"
          className="button ghost"
          aria-expanded={expanded}
          aria-controls="analytics-consent-detail"
          onClick={() => setExpanded((value) => !value)}
        >
          View analytics settings
        </button>
      </div>
    </aside>
  );
}
