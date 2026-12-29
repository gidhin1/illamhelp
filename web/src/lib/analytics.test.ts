import { afterEach, describe, expect, it, vi } from "vitest";

import type { AnalyticsEventPayload } from "@illamhelp/shared-types";

import { collect, resetCollector } from "./analytics-collector";
import { login, requestConnection } from "./api";
import { invitationReceipt } from "../../../packages/shared-types/test/connection-fixture";
import { SESSION_CHANGE, SESSION_RENEWED } from "../components/session/session-storage";
import {
  ANALYTICS_CONSENT_STORAGE_KEY, analyticsPreferenceStatus, captureAnalytics, captureUtmFromLocation, identifyAnalyticsUser,
  readAnalyticsConsent, resetAnalytics, setAnalyticsConsent, watchAnalyticsBoundaries, trackEvent, trackPageView
} from "./analytics";

vi.mock("./analytics-collector", async importOriginal => ({
  ...await importOriginal<typeof import("./analytics-collector")>(),
  collect: vi.fn(), resetCollector: vi.fn()
}));

function installWindow(search = "") {
  const values = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn((key: string) => { values.delete(key); })
  };
  const events = new EventTarget();
  vi.stubGlobal("window", {
    location: new URL("http://localhost:3000/" + search), localStorage: storage,
    dispatchEvent: events.dispatchEvent.bind(events), addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events)
  });
  vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "G-PLAYWRIGHT");
  vi.stubEnv("NEXT_PUBLIC_ANALYTICS_CAMPAIGNS", "qa/e2e/launch");
  return storage;
}

const eventFixtures: AnalyticsEventPayload[] = [
  { event: "landing_viewed", params: { surface: "web", route: "/" } },
  { event: "page_viewed", params: { surface: "web", route: "/jobs" } },
  { event: "signup_started", params: { surface: "web", source: "register_page" } },
  { event: "signup_completed", params: { surface: "web", method: "password", user_type: "both" } },
  { event: "login_completed", params: { surface: "web", method: "password" } },
  {
    event: "legal_consent_updated",
    params: { surface: "web", analytics_consent: "granted", ad_consent: "denied" }
  },
  { event: "profile_updated", params: { surface: "web", fields_changed_count: 2 } },
  {
    event: "profile_media_uploaded",
    params: { surface: "web", media_kind: "image", media_count: 1 }
  },
  { event: "job_created", params: { surface: "web", visibility: "public" } },
  {
    event: "job_media_uploaded",
    params: { surface: "web", media_kind: "video", media_count: 1 }
  },
  { event: "job_applied", params: { surface: "web" } },
  { event: "connection_requested", params: { surface: "web", source: "search" } },
  { event: "connection_accepted", params: { surface: "web" } },
  { event: "consent_requested", params: { surface: "web", field_count: 2 } },
  { event: "consent_granted", params: { surface: "web", field_count: 1 } },
  { event: "consent_revoked", params: { surface: "web" } },
  { event: "verification_started", params: { surface: "web" } },
  {
    event: "verification_submitted",
    params: { surface: "web" }
  },
  { event: "help_topic_viewed", params: { surface: "web" } },
  { event: "faq_viewed", params: { surface: "web" } },
  {
    event: "legal_document_viewed",
    params: { surface: "web", document_type: "privacy_policy", version: "2026-06-14" }
  }
];
const grant = { analytics: "granted", ads: "denied" } as const;
const deny = { analytics: "denied", ads: "denied" } as const;
const approved = "?utm_source=qa&utm_medium=e2e&utm_campaign=launch";

describe("web analytics boundaries", () => {
  afterEach(() => {
    resetAnalytics();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("tracks only a confirmed outgoing invitation and never includes either member ID", async () => {
    installWindow();
    setAnalyticsConsent(grant);
    vi.mocked(collect).mockClear();
    const intent = { viewerId: "private_A", targetUserId: "private_B" };
    const row = invitationReceipt(intent.viewerId, intent.targetUserId);
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(row, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ ...row, userAId: "other" }, { status: 201 }))
      .mockResolvedValueOnce(Response.json(invitationReceipt(intent.viewerId, intent.targetUserId, "declined"), { status: 201 }))
      .mockResolvedValueOnce(Response.json(invitationReceipt(intent.viewerId, intent.targetUserId, "accepted"), { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ...row, requestedByUserId: intent.targetUserId }, { status: 201 }))
      .mockResolvedValueOnce(Response.json(row, { status: 201 })));
    await expect(requestConnection(intent, "token")).rejects.toThrow();
    await expect(requestConnection(intent, "token")).rejects.toThrow();
    for (let index = 0; index < 3; index++) await requestConnection(intent, "token");
    expect(collect).not.toHaveBeenCalled();
    await requestConnection(intent, "token", "search");
    expect(collect).toHaveBeenCalledExactlyOnceWith("connection_requested", { surface: "web", source: "search" }, expect.any(Function));
  });

  it("never retains attribution or invokes the sink before permission", () => {
    const storage = installWindow(approved);
    captureUtmFromLocation();
    trackPageView("/");
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
    window.location.search = "";
    setAnalyticsConsent(grant);
    expect(collect).toHaveBeenCalledWith("legal_consent_updated", {
      surface: "web", analytics_consent: "granted", ad_consent: "denied"
    }, expect.any(Function));
  });

  it("supports the local consent override only in a nonproduction test sink", () => {
    installWindow();
    vi.stubEnv("NEXT_PUBLIC_E2E_ANALYTICS_CONSENT", "granted");
    trackPageView("/");
    expect(collect).toHaveBeenCalledExactlyOnceWith("landing_viewed", { surface: "web", route: "/" }, expect.any(Function));
    vi.stubEnv("NODE_ENV", "production");
    expect(readAnalyticsConsent().analytics).toBe("denied");
  });

  it("TC-DAT-005-A never activates a damaged receipt or an ambiguous test destination", () => {
    const storage = installWindow();
    storage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, '{"analytics":"granted"}');
    expect(readAnalyticsConsent()).toMatchObject({ analytics: "denied", updatedAt: "" });
    trackPageView("/");
    storage.removeItem(ANALYTICS_CONSENT_STORAGE_KEY);
    vi.stubEnv("NEXT_PUBLIC_E2E_ANALYTICS_CONSENT", "granted");
    vi.stubEnv("NEXT_PUBLIC_GTM_ID", "GTM-ABC123");
    trackPageView("/");
    expect(collect).not.toHaveBeenCalled();
  });

  it.each(["initially off", "withdraw", "regrant", "replacement", "other tab", "renewal"])(
    "TC-DAT-005-A binds an in-flight request to the original permission and login (%s)", async transition => {
      const storage = installWindow();
      if (transition !== "initially off") setAnalyticsConsent(grant);
      identifyAnalyticsUser("first");
      let finish!: (value: Response) => void;
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
      const submitted = login({ username: "fixture", password: "fixture" });
      if (transition === "withdraw" || transition === "regrant") setAnalyticsConsent(deny);
      if (transition === "initially off" || transition === "regrant") setAnalyticsConsent(grant);
      if (transition === "replacement") identifyAnalyticsUser("second");
      // A storage change can be visible before the browser delivers its event.
      if (transition === "other tab") storage.setItem(SESSION_CHANGE, "next");
      if (transition === "renewal") storage.setItem(SESSION_RENEWED, "rotated");
      vi.mocked(collect).mockClear();
      finish(Response.json({ userId: "fixture" }, { status: 201 }));
      await expect(submitted).resolves.toMatchObject({ userId: "fixture" });
      if (transition === "renewal") {
        expect(collect).toHaveBeenCalledExactlyOnceWith("login_completed",
          { surface: "web", method: "password" }, expect.any(Function));
      } else expect(collect).not.toHaveBeenCalled();
    }
  );

  it("TC-ANA-005-A retires queued attribution before a new login even without a storage event", () => {
    const storage = installWindow(approved);
    setAnalyticsConsent(grant);
    const late = captureAnalytics();
    storage.setItem(SESSION_CHANGE, "replacement");
    late("faq_viewed", { surface: "web" });
    expect(collect).toHaveBeenCalledTimes(1);
    trackPageView("/profile");
    expect(collect).toHaveBeenLastCalledWith("page_viewed", { surface: "web", route: "/profile" },
      expect.any(Function));
  });

  it("projects the event vocabulary onto safe fields and a campaign allowlist", () => {
    const storage = installWindow(approved + "&utm_term=private_name&utm_content=private_coordinates");
    setAnalyticsConsent({ ...grant, ads: "granted" });
    identifyAnalyticsUser("private_subject");
    for (const { event, params } of eventFixtures) trackEvent(event, params);
    const sent = vi.mocked(collect).mock.calls;
    expect(sent.map(([name]) => name)).toEqual(expect.arrayContaining(eventFixtures.map(({ event }) => event)));
    expect(sent[0][1]).toMatchObject({ utm_source: "qa", utm_medium: "e2e", utm_campaign: "launch", ad_consent: "denied" });
    expect(JSON.stringify(sent)).not.toMatch(/private_|user_id|document_count|utm_term|utm_content/);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledWith(ANALYTICS_CONSENT_STORAGE_KEY, expect.not.stringContaining("utm_"));
  });

  it("drops private values, unknown events, mixed and duplicate campaign values", () => {
    installWindow(approved + "&utm_campaign=private_token");
    setAnalyticsConsent(grant);
    trackPageView("/jobs/private_job?token=private_token#private_fragment");
    trackPageView("/profile/private_name");
    trackPageView("/anything/private_path");
    const submit = { surface: "web", document_type: "private_type", request_id: "private_id" } as const;
    trackEvent("verification_submitted", submit);
    trackEvent("job_created", { surface: "web", visibility: "private_text" });
    trackEvent("private_event" as "verification_submitted", submit);
    expect(collect).toHaveBeenCalledWith("page_viewed", { surface: "web", route: "/jobs/[id]" }, expect.any(Function));
    expect(collect).toHaveBeenCalledWith("page_viewed", { surface: "web", route: "/profile/[userId]" }, expect.any(Function));
    expect(collect).toHaveBeenCalledWith("verification_submitted", { surface: "web" }, expect.any(Function));
    expect(JSON.stringify(vi.mocked(collect).mock.calls)).not.toMatch(/private_|utm_/);
  });

  it.each(["logout", "replacement", "withdrawal", "other tab"])("rotates the collector and forgets campaigns at %s", boundary => {
    installWindow(approved);
    const stop = watchAnalyticsBoundaries();
    setAnalyticsConsent(grant);
    identifyAnalyticsUser("private_A");
    expect(collect).toHaveBeenCalledWith("legal_consent_updated", expect.objectContaining({ utm_campaign: "launch" }), expect.any(Function));
    if (boundary === "logout") identifyAnalyticsUser(null);
    if (boundary === "replacement") identifyAnalyticsUser("private_B");
    if (boundary === "other tab") window.dispatchEvent(Object.assign(new Event("storage"), { key: ANALYTICS_CONSENT_STORAGE_KEY }));
    if (boundary === "withdrawal") {
      setAnalyticsConsent(deny);
      trackPageView("/jobs");
      expect(collect).toHaveBeenCalledTimes(1);
      setAnalyticsConsent(grant);
    }
    expect(resetCollector).toHaveBeenCalled();
    identifyAnalyticsUser("private_B");
    captureUtmFromLocation();
    trackPageView("/faq");
    expect(collect).toHaveBeenLastCalledWith("page_viewed", { surface: "web", route: "/faq" }, expect.any(Function));
    stop();
  });

  it.each(["logout", "replacement", "other tab"])("retires an unconsented landing on %s before B grants", boundary => {
    installWindow(approved);
    identifyAnalyticsUser("private_A");
    captureUtmFromLocation();
    if (boundary === "logout") identifyAnalyticsUser(null);
    if (boundary === "other tab") resetAnalytics();
    identifyAnalyticsUser("private_B");
    setAnalyticsConsent(grant);
    trackPageView("/jobs");
    expect(collect).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(collect).mock.calls)).not.toMatch(/utm_/);
  });

  it("keeps the original anonymous landing eligible through session initialization", () => {
    installWindow(approved);
    resetAnalytics();
    captureUtmFromLocation();
    setAnalyticsConsent(grant);
    expect(collect).toHaveBeenCalledWith("legal_consent_updated", expect.objectContaining({ utm_campaign: "launch" }), expect.any(Function));
  });

  it("removes a previous grant for reloads and other tabs when saving withdrawal fails", () => {
    const storage = installWindow(approved);
    setAnalyticsConsent(grant);
    storage.setItem.mockImplementationOnce(() => { throw new Error("quota"); });
    expect(setAnalyticsConsent(deny).analytics).toBe("denied");
    expect(storage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBeNull();
    trackPageView("/profile");
    expect(collect).toHaveBeenCalledTimes(1);
    setAnalyticsConsent(deny);
  });

  it("fails closed when storage is blocked, including a failed withdrawal", () => {
    const storage = installWindow();
    setAnalyticsConsent(grant);
    storage.getItem.mockImplementationOnce(() => { throw new Error("unavailable"); });
    trackPageView("/profile");
    storage.setItem.mockImplementationOnce(() => { throw new Error("unavailable"); });
    storage.removeItem.mockImplementationOnce(() => { throw new Error("unavailable"); });
    expect(setAnalyticsConsent(deny).analytics).toBe("denied");
    expect(analyticsPreferenceStatus()).toBe("retry-withdrawal");
    expect(setAnalyticsConsent(grant).analytics).toBe("denied");
    trackPageView("/profile");
    expect(collect).toHaveBeenCalledTimes(1);
    setAnalyticsConsent(deny);
    expect(analyticsPreferenceStatus()).toBe("denied");
  });

  it("keeps both choices available when a grant cannot be stored", () => {
    const storage = installWindow();
    storage.setItem.mockImplementationOnce(() => { throw new Error("full"); });
    setAnalyticsConsent(grant);
    expect(analyticsPreferenceStatus()).toBe("retry-grant");
    expect(collect).not.toHaveBeenCalled();
    setAnalyticsConsent(deny);
    expect(analyticsPreferenceStatus()).toBe("denied");
  });
});
