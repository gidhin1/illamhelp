"use client";

import {
  analyticsFields, analyticsRoute, type AnalyticsConsentChoice, type AnalyticsEventName, type AnalyticsParamsByEvent
} from "@illamhelp/shared-types";
import { collect, resetCollector } from "./analytics-collector";

export const ANALYTICS_CONSENT_STORAGE_KEY = "illamhelp.analyticsConsent";
const consentEvent = "illamhelp:analytics-consent";
const denied: AnalyticsConsentChoice = { analytics: "denied", ads: "denied", updatedAt: "" };
let failedWrite = false;
let campaign: Record<string, string> | undefined;
let subject: string | undefined;
// Consume the landing opportunity once. Retiring a session must not read the old URL again.
const consumedLandings = new WeakSet<Window>();

export function subscribeAnalyticsConsent(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key === ANALYTICS_CONSENT_STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(consentEvent, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(consentEvent, listener);
  };
}

export function watchAnalyticsBoundaries(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === ANALYTICS_CONSENT_STORAGE_KEY || event.key === null) resetAnalytics();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("pagehide", resetAnalytics);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pagehide", resetAnalytics);
  };
}

export function e2eAnalyticsConsentGranted(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_E2E_ANALYTICS_CONSENT === "granted"
    && process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID === "G-PLAYWRIGHT";
}

export function readAnalyticsConsent(): AnalyticsConsentChoice {
  if (typeof window === "undefined" || failedWrite) return denied;
  try {
    const stored = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (!stored) return e2eAnalyticsConsentGranted() ? { ...denied, analytics: "granted" } : denied;
    const parsed = JSON.parse(stored) as Partial<AnalyticsConsentChoice>;
    return {
      analytics: parsed.analytics === "granted" ? "granted" : "denied", ads: "denied",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : ""
    };
  } catch {
    resetAnalytics();
    return denied;
  }
}

export function hasStoredAnalyticsConsent(): boolean {
  return readAnalyticsConsent().updatedAt !== "";
}

export function setAnalyticsConsent(choice: Omit<AnalyticsConsentChoice, "updatedAt">): AnalyticsConsentChoice {
  if (typeof window === "undefined") return denied;
  const saved: AnalyticsConsentChoice = { analytics: choice.analytics, ads: "denied", updatedAt: new Date().toISOString() };
  if (choice.analytics !== "granted") {
    consumedLandings.add(window);
    resetAnalytics();
  }
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, JSON.stringify(saved));
    failedWrite = false;
  } catch {
    failedWrite = true;
    resetAnalytics();
    if (choice.analytics === "denied") {
      // A full store can reject writes but still allow deletion. This also
      // triggers storage events in other tabs and prevents restoring an old grant.
      try {
        window.localStorage.removeItem(ANALYTICS_CONSENT_STORAGE_KEY);
      } catch {
        // Storage is inaccessible. Keep this tab off and report the failed save.
      }
    }
    window.dispatchEvent(new Event(consentEvent));
    return denied;
  }
  window.dispatchEvent(new Event(consentEvent));
  if (saved.analytics === "granted") {
    captureUtmFromLocation();
    trackEvent("legal_consent_updated", { surface: "web", analytics_consent: "granted", ad_consent: "denied" });
  }
  return saved;
}

export function resetAnalytics(): void {
  // A new member must never inherit an earlier member's still-open landing URL,
  // even when the first member never granted consent. Initial anonymous setup
  // also calls resetAnalytics and has no prior subject to retire.
  if (subject && typeof window !== "undefined") consumedLandings.add(window);
  subject = undefined;
  campaign = undefined;
  resetCollector();
}

// Compare subjects locally only. Never attach the account or a persistent pseudonym to events.
export function identifyAnalyticsUser(next: string | null | undefined): void {
  if (!next || (subject && subject !== next)) resetAnalytics();
  subject = next ?? undefined;
}

export function captureUtmFromLocation(): void {
  if (typeof window === "undefined" || consumedLandings.has(window) || readAnalyticsConsent().analytics !== "granted") return;
  consumedLandings.add(window);
  if (!process.env.NEXT_PUBLIC_GTM_ID && !process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID) return;
  // Only an exact deployment-approved tuple can be retained, in memory for this page session.
  const allowed = (process.env.NEXT_PUBLIC_ANALYTICS_CAMPAIGNS ?? "").split(",");
  const params = new URLSearchParams(window.location.search);
  const keys = ["utm_source", "utm_medium", "utm_campaign"];
  const parts = keys.map(key => params.getAll(key));
  if (!parts.every(values => values.length === 1 && /^[a-z0-9_-]{1,40}$/.test(values[0]))) return;
  if (allowed.includes(parts.map(([value]) => value).join("/"))) {
    campaign = Object.fromEntries(keys.map((key, i) => [key, parts[i][0]]));
  }
}

export function trackEvent<T extends AnalyticsEventName>(event: T, params: AnalyticsParamsByEvent[T]): void {
  if (typeof window === "undefined" || readAnalyticsConsent().analytics !== "granted") return;
  const fields = analyticsFields("web", event, params);
  if (fields) collect(event, { ...fields, ...campaign });
}

export function trackPageView(pathname: string): void {
  const route = analyticsRoute(pathname, "web");
  trackEvent(route === "/" ? "landing_viewed" : "page_viewed", { surface: "web", route });
}
