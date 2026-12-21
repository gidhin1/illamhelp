import {
  analyticsFields, type AnalyticsConsentChoice, type AnalyticsEventName, type AnalyticsParamsByEvent
} from "@illamhelp/shared-types";

type BridgeResult = void | Promise<void>;
type NativeAnalyticsBridge = {
  logEvent?: (event: string, params: Record<string, unknown>) => BridgeResult;
  setConsent?: (choice: { analytics: boolean; ads: boolean }) => BridgeResult;
  setUserId?: (id: null) => BridgeResult;
  resetAnalyticsData?: () => BridgeResult;
};

let consent: AnalyticsConsentChoice = { analytics: "denied", ads: "denied", updatedAt: "" };
let subject: string | undefined;
let activeBridge: NativeAnalyticsBridge | undefined;
let generation = { announceGrant: false };
let resetting = false;

function bridge(): NativeAnalyticsBridge | undefined {
  return (globalThis as typeof globalThis & { illamhelpNativeAnalytics?: NativeAnalyticsBridge })
    .illamhelpNativeAnalytics;
}

export function readAnalyticsConsent(): AnalyticsConsentChoice {
  return consent;
}

// Drop events until the latest reset succeeds. Serialize SDK writes so a delayed
// grant from an earlier account cannot finish after a newer withdrawal.
async function configureBridge(announceGrant = false): Promise<void> {
  activeBridge = undefined;
  generation = { announceGrant };
  if (resetting) return;
  resetting = true;
  let current;
  do {
    current = generation;
    try {
      const sdk = bridge();
      if (!sdk) continue;
      const deny = sdk.setConsent?.({ analytics: false, ads: false });
      if (deny) await deny;
      const clear = sdk.setUserId?.(null);
      if (clear) await clear;
      const reset = sdk.resetAnalyticsData?.();
      if (reset) await reset;
      if (current !== generation || sdk !== bridge() || consent.analytics !== "granted"
        || !sdk.resetAnalyticsData || !sdk.setConsent) continue;

      const grant = sdk.setConsent({ analytics: true, ads: false });
      if (grant) await grant;
      if (current !== generation || sdk !== bridge()) continue;
      activeBridge = sdk;
      if (current.announceGrant) {
        trackEvent("legal_consent_updated", {
          surface: "mobile", analytics_consent: "granted", ad_consent: "denied"
        });
      }
    } catch {
      // A failed reset leaves dispatch closed without interrupting sign-in or sign-out.
    }
  } while (current !== generation);
  resetting = false;
}

export function resetAnalytics(): void {
  subject = undefined;
  void configureBridge();
}

export function restoreAnalyticsConsent(choice: AnalyticsConsentChoice): void {
  consent = { ...choice, ads: "denied" };
  void configureBridge();
}

export function setAnalyticsConsent(choice: AnalyticsConsentChoice): AnalyticsConsentChoice {
  consent = { ...choice, ads: "denied" };
  void configureBridge(choice.analytics === "granted");
  return consent;
}

export function identifyAnalyticsUser(next: string | null | undefined): void {
  if (!next || (subject && subject !== next)) resetAnalytics();
  subject = next ?? undefined;
}

// Capture before a request starts. Checking only at completion could report an
// earlier action under a new permission or a different member's session.
export function captureAnalytics(): typeof trackEvent {
  if (!activeBridge || consent.analytics !== "granted") return () => {};
  const started = generation;
  const member = subject;
  return (name, params) => {
    if (started === generation && member === subject) trackEvent(name, params);
  };
}

export function trackEvent<T extends AnalyticsEventName>(name: T, params: AnalyticsParamsByEvent[T]): void {
  if (!activeBridge || consent.analytics !== "granted") return;
  const current = generation;
  const disable = () => {
    if (current === generation) activeBridge = undefined;
  };
  try {
    const fields = analyticsFields("mobile", name, params);
    if (fields && bridge() === activeBridge) {
      const logged = activeBridge.logEvent?.(name, fields);
      if (logged) void logged.catch(disable);
    }
  } catch {
    disable();
  }
}

export function trackPageView(route: string): void {
  trackEvent("page_viewed", { surface: "mobile", route });
}
