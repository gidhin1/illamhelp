// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnalyticsViewTracker } from "./AnalyticsViewTracker";
import { resetAnalytics, setAnalyticsConsent } from "@/lib/analytics";
import { collect } from "@/lib/analytics-collector";

vi.mock("@/lib/analytics-collector", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/analytics-collector")>(),
  collect: vi.fn(), resetCollector: vi.fn()
}));

afterEach(() => {
  cleanup();
  resetAnalytics();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each(["later grant", "withdrawal", "regrant", "logout", "unchanged"])(
  "TC-DAT-005-A delayed view honours its original measurement window (%s)", change => {
    vi.useFakeTimers();
    vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "G-PLAYWRIGHT");
    vi.stubEnv("NEXT_PUBLIC_GTM_ID", "");
    const grant = { analytics: "granted", ads: "denied" } as const;
    if (change !== "later grant") setAnalyticsConsent(grant);
    render(<AnalyticsViewTracker event="faq_viewed" params={{ surface: "web" }} />);
    if (change === "withdrawal" || change === "regrant") setAnalyticsConsent({ ...grant, analytics: "denied" });
    if (change === "regrant" || change === "later grant") setAnalyticsConsent(grant);
    if (change === "logout") resetAnalytics();
    vi.mocked(collect).mockClear();
    vi.advanceTimersByTime(1_000);
    if (change === "unchanged") {
      expect(collect).toHaveBeenCalledExactlyOnceWith("faq_viewed", { surface: "web" }, expect.any(Function));
    } else expect(collect).not.toHaveBeenCalled();
  }
);
