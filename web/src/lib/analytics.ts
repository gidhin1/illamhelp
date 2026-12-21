"use client";

import {
  analyticsFields, analyticsRoute, parseAnalyticsConsent,
  type AnalyticsConsentChoice, type AnalyticsEventName, type AnalyticsParamsByEvent
} from "@illamhelp/shared-types";
import { captureDirectLogin, loginSignal, SESSION_CHANGE } from "../components/session/session-storage";
import { analyticsDestination, collect, resetCollector } from "./analytics-collector";
import { hostedSessionMarker } from "./member-session";

export const ANALYTICS_CONSENT_STORAGE_KEY = "illamhelp.analyticsConsent";
const consentEvent = "illamhelp:analytics-consent";
const denied: AnalyticsConsentChoice = { analytics: "denied", ads: "denied", updatedAt: "" };
let failedWrite: AnalyticsConsentChoice["analytics"] | undefined;
let campaign: Record<string, string> | undefined;
let subject: string | undefined;
let permission: {
  updatedAt: string;
  login: string | null;
  hosted: string | null;
  directUnchanged: () => boolean;
  destination: string;
} | undefined;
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
    if (event.key === ANALYTICS_CONSENT_STORAGE_KEY || event.key === SESSION_CHANGE || event.key === null) resetAnalytics();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("pagehide", resetAnalytics);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pagehide", resetAnalytics);
  };
}

function e2eAnalyticsConsentGranted(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_E2E_ANALYTICS_CONSENT === "granted"
    && analyticsDestination() === "G-PLAYWRIGHT";
}

export function readAnalyticsConsent(): AnalyticsConsentChoice {
  if (typeof window === "undefined" || failedWrite) return denied;
  try {
    const stored = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (stored === null && e2eAnalyticsConsentGranted()) return { ...denied, analytics: "granted" };
    return parseAnalyticsConsent(stored);
  } catch {
    resetAnalytics();
    return denied;
  }
}

export function analyticsPreferenceStatus() {
  if (failedWrite === "denied") return "retry-withdrawal";
  if (failedWrite === "granted") return "retry-grant";
  const choice = readAnalyticsConsent();
  return choice.updatedAt || choice.analytics === "granted" ? choice.analytics : "unset";
}

export const analyticsSaveWarning = "Analytics are off in this tab. Your choice may reset when you reload. Retry saving now.";

export function setAnalyticsConsent(choice: Omit<AnalyticsConsentChoice, "updatedAt">): AnalyticsConsentChoice {
  if (typeof window === "undefined") return denied;
  if (failedWrite === "denied" && choice.analytics === "granted") return denied;
  const saved: AnalyticsConsentChoice = { analytics: choice.analytics, ads: "denied", updatedAt: new Date().toISOString() };
  if (choice.analytics !== "granted") {
    consumedLandings.add(window);
    resetAnalytics();
  }
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, JSON.stringify(saved));
    failedWrite = undefined;
  } catch {
    failedWrite = choice.analytics;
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
  permission = undefined;
  campaign = undefined;
  resetCollector();
}

// Compare subjects locally only. Never attach the account or a persistent pseudonym to events.
export function identifyAnalyticsUser(next: string | null | undefined): void {
  if (!next || (subject && subject !== next)) resetAnalytics();
  subject = next ?? undefined;
}

export function captureUtmFromLocation(): void {
  if (typeof window === "undefined" || consumedLandings.has(window) || !currentPermission()) return;
  consumedLandings.add(window);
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

// Compare only local, non-authenticating signals. Never pass them to the frame.
function currentPermission(): typeof permission {
  const choice = readAnalyticsConsent();
  const destination = analyticsDestination();
  if (choice.analytics !== "granted" || !destination) {
    if (permission) resetAnalytics();
    return;
  }
  try {
    const login = loginSignal();
    const hosted = hostedSessionMarker();
    if (permission && (permission.updatedAt !== choice.updatedAt || permission.login !== login ||
        permission.hosted !== hosted || permission.destination !== destination || !permission.directUnchanged())) {
      resetAnalytics();
    }
    if (!permission) {
      const directUnchanged = captureDirectLogin();
      if (!directUnchanged) return;
      permission = { updatedAt: choice.updatedAt, login, hosted, directUnchanged, destination };
    }
    return permission;
  } catch {
    resetAnalytics();
    return;
  }
}

// Start the measurement with the action. A later grant cannot authorize an
// earlier action, even after withdrawing and re-granting in the same tick.
export function captureAnalytics(): typeof trackEvent {
  const started = currentPermission();
  if (!started) return () => {};
  const isCurrent = () => started === permission && started === currentPermission();
  return (event, params) => {
    if (!isCurrent()) return;
    const fields = analyticsFields("web", event, params);
    if (fields) collect(event, { ...fields, ...campaign }, isCurrent);
  };
}

export function trackEvent<T extends AnalyticsEventName>(event: T, params: AnalyticsParamsByEvent[T]): void {
  captureAnalytics()(event, params);
}

export function trackPageView(pathname: string): void {
  const route = analyticsRoute(pathname, "web");
  trackEvent(route === "/" ? "landing_viewed" : "page_viewed", { surface: "web", route });
}
