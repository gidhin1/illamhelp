import { afterEach, describe, expect, it, vi } from "vitest";

import type { AnalyticsEventPayload } from "@illamhelp/shared-types";
import { rpcAsset } from "../../packages/media-client/test/fixture";
import { invitationReceipt } from "../../packages/shared-types/test/connection-fixture";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const mobileFixtures: AnalyticsEventPayload[] = [
  { event: "landing_viewed", params: { surface: "mobile", route: "home" } },
  { event: "page_viewed", params: { surface: "mobile", route: "jobs-discover" } },
  { event: "signup_started", params: { surface: "mobile", source: "register_form" } },
  { event: "signup_completed", params: { surface: "mobile", method: "password", user_type: "both" } },
  { event: "login_completed", params: { surface: "mobile", method: "password" } },
  {
    event: "legal_consent_updated",
    params: { surface: "mobile", analytics_consent: "granted", ad_consent: "denied" }
  },
  { event: "profile_updated", params: { surface: "mobile", fields_changed_count: 2 } },
  {
    event: "profile_media_uploaded",
    params: { surface: "mobile", media_kind: "mixed", media_count: 3 }
  },
  { event: "job_created", params: { surface: "mobile", visibility: "connections_only" } },
  {
    event: "job_media_uploaded",
    params: { surface: "mobile", media_kind: "video", media_count: 1 }
  },
  { event: "job_applied", params: { surface: "mobile" } },
  { event: "connection_requested", params: { surface: "mobile", source: "profile" } },
  { event: "connection_accepted", params: { surface: "mobile" } },
  { event: "consent_requested", params: { surface: "mobile", field_count: 2 } },
  { event: "consent_granted", params: { surface: "mobile", field_count: 1 } },
  { event: "consent_revoked", params: { surface: "mobile" } },
  { event: "verification_started", params: { surface: "mobile" } },
  {
    event: "verification_submitted",
    params: { surface: "mobile" }
  },
  { event: "help_topic_viewed", params: { surface: "mobile" } },
  { event: "faq_viewed", params: { surface: "mobile" } },
  {
    event: "legal_document_viewed",
    params: { surface: "mobile", document_type: "terms", version: "2026-06-14" }
  }
];

async function loadAnalytics(): Promise<typeof import("./analytics")> {
  vi.resetModules();
  return import("./analytics");
}

describe("mobile analytics", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("no-ops until analytics consent is granted", async () => {
    const logEvent = vi.fn();
    vi.stubGlobal("illamhelpNativeAnalytics", { logEvent });
    const analytics = await loadAnalytics();

    analytics.trackEvent("page_viewed", { surface: "mobile", route: "home" });

    expect(logEvent).not.toHaveBeenCalled();
  });


  const grant = { analytics: "granted", ads: "denied", updatedAt: "2026-12-15T00:00:00Z" } as const;
  function installBridge() {
    const sdk = { logEvent: vi.fn(), setConsent: vi.fn(), setUserId: vi.fn(), resetAnalyticsData: vi.fn() };
    vi.stubGlobal("illamhelpNativeAnalytics", sdk);
    return sdk;
  }

  it.each(["unchanged", "no initial permission", "withdraw and regrant", "new member", "same member signs back in", "anonymous to member"])(
    "TC-DAT-005-A and TC-ANA-005-A scope every delayed mobile API event to its start (%s)", async transition => {
      const sdk = installBridge();
      const analytics = await loadAnalytics();
      const api = await import("./api");
      if (transition !== "no initial permission") analytics.restoreAnalyticsConsent(grant);
      if (transition !== "anonymous to member") analytics.identifyAnalyticsUser("private_A");
      const documents = { documentMediaIds: ["private_file"], documentType: "government_id" };
      let finish!: () => void;
      const hold = new Promise<void>(resolve => { finish = resolve; });
      let media = 0;
      let dispatched!: () => void;
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        dispatched();
        await hold;
        if (url.endsWith("/auth/register")) return Response.json({ code: "EMAIL_VERIFICATION_REQUIRED" }, { status: 202 });
        if (url.endsWith("/CompleteUpload")) return rpcAsset("approved", "image", media++ ? "profile" : "job");
        if (url.endsWith("/connections/request")) return Response.json(invitationReceipt("private_A", "private"), { status: 201 });
        if (url.endsWith("/jobs")) return new Response(JSON.stringify({
          id: "ae339bb4-5f60-4892-b400-14812906cc66", seekerUserId: "owner", status: "posted", category: "repair",
          title: "private", description: "private", locationText: "private", visibility: "public"
        }), { status: 201 });
        return new Response(JSON.stringify({
          id: "private_record", userType: "both", createdAt: grant.updatedAt, ...documents, bookingEligible: false,
          status: url.endsWith("/grant") ? "active" : "pending"
        }));
      }));

      const actions = [
        () => api.register({ acceptedLegalAt: grant.updatedAt, acceptedTermsVersion: "terms", acceptedPrivacyPolicyVersion: "privacy",
          acceptanceSource: "mobile", username: "private", email: "private@example.test", firstName: "private", password: "private" }),
        () => api.login({ username: "private", password: "private" }),
        () => api.createJob({ category: "repair", title: "private", description: "private", locationText: "private", visibility: "public" }, "token"),
        () => api.applyToJob("job", {}, "token"),
        () => api.requestConnection({ targetUserId: "private", viewerId: "private_A" }, "token"),
        () => api.acceptConnection("invitation", "token"),
        () => api.updateMyProfile({ editToken: "private", firstName: "private" }, "token"),
        () => api.requestConsentAccess({ ownerUserId: "owner", connectionId: "pair", requestedFields: ["phone"], purpose: "private" }, "token"),
        () => api.grantConsent("request", { grantedFields: ["phone"], purpose: "private" }, "token"),
        () => api.revokeConsent("grant", { reason: "private" }, "token"),
        () => api.completeMediaUpload("media-1", {}, "token"),
        () => api.completeMediaUpload("media-2", {}, "token"),
        () => api.submitVerification(documents, "token")
      ];
      // Ensure every request has left its command queue before changing permission.
      const pending = [];
      for (const start of actions) {
        const sent = new Promise<void>(resolve => { dispatched = resolve; });
        const result = start();
        await Promise.race([sent, result]);
        pending.push(result);
      }
      if (transition === "withdraw and regrant") analytics.setAnalyticsConsent({ ...grant, analytics: "denied" });
      if (transition === "withdraw and regrant" || transition === "no initial permission") analytics.setAnalyticsConsent(grant);
      if (transition === "new member" || transition === "anonymous to member") analytics.identifyAnalyticsUser("private_B");
      if (transition === "same member signs back in") {
        analytics.resetAnalytics();
        analytics.identifyAnalyticsUser("private_A");
      }
      sdk.logEvent.mockClear();
      finish();
      expect(await Promise.all(pending)).toHaveLength(13);
      const expected = [
        "signup_completed", "login_completed", "job_created", "job_applied", "connection_requested", "connection_accepted",
        "profile_updated", "consent_requested", "consent_granted", "consent_revoked", "job_media_uploaded",
        "profile_media_uploaded", "verification_submitted"
      ];
      expect(sdk.logEvent.mock.calls.map(([name]) => name).sort()).toEqual(transition === "unchanged" ? expected.sort() : []);
      expect(JSON.stringify(sdk.logEvent.mock.calls)).not.toContain("private");
    }
  );

  it("tracks only a confirmed outgoing invitation and never includes either member ID", async () => {
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    const { requestConnection } = await import("./api");
    analytics.restoreAnalyticsConsent(grant);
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
    expect(sdk.logEvent).not.toHaveBeenCalled();
    await requestConnection(intent, "token", "search");
    expect(sdk.logEvent).toHaveBeenCalledExactlyOnceWith("connection_requested", { surface: "mobile", source: "search" });
  });

  it("sends only permitted fields and screen names to a reset-capable bridge", async () => {
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    analytics.setAnalyticsConsent(grant);
    analytics.identifyAnalyticsUser("private_A");
    for (const fixture of mobileFixtures) analytics.trackEvent(fixture.event, fixture.params);
    expect(sdk.logEvent.mock.calls.map(([name]) => name)).toEqual(
      expect.arrayContaining(mobileFixtures.map(({ event }) => event))
    );
    analytics.trackPageView("jobs-posted?title=private_job");
    analytics.trackPageView("private_screen");
    const params = { surface: "mobile", document_type: "private_doc", requestId: "private_id" } as const;
    analytics.trackEvent("verification_submitted", params);
    analytics.trackEvent("consent_requested", { surface: "mobile", field_count: 919876543210 });
    expect(sdk.logEvent).toHaveBeenCalledWith("page_viewed", { surface: "mobile", route: "jobs-posted" });
    expect(sdk.logEvent).toHaveBeenCalledWith("job_media_uploaded", { surface: "mobile", media_kind: "video", media_count: 1 });
    expect(JSON.stringify(sdk.logEvent.mock.calls)).not.toMatch(/private_|user_id|919876543210/);
    expect(sdk.setUserId.mock.calls).toEqual([[null]]);
  });

  it("rotates state at sign-out, account replacement and withdrawal", async () => {
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    analytics.setAnalyticsConsent(grant);
    analytics.identifyAnalyticsUser("private_A");
    analytics.identifyAnalyticsUser("private_A");
    expect(sdk.resetAnalyticsData).toHaveBeenCalledTimes(1);
    analytics.identifyAnalyticsUser("private_B");
    analytics.resetAnalytics();
    analytics.setAnalyticsConsent({ ...grant, analytics: "denied" });
    expect(sdk.resetAnalyticsData).toHaveBeenCalledTimes(4);
    expect(sdk.setConsent).toHaveBeenLastCalledWith({ analytics: false, ads: false });
    analytics.trackPageView("profile");
    expect(sdk.logEvent).toHaveBeenCalledTimes(1);
  });

  it("waits for each async bridge step and drops page views during an account change", async () => {
    vi.useFakeTimers();
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    analytics.identifyAnalyticsUser("private_A");
    analytics.restoreAnalyticsConsent(grant);

    let sdkIdentity = "A";
    const identities: string[] = [];
    const delay = () => new Promise<void>(resolve => setTimeout(resolve, 5));
    sdk.setConsent.mockImplementation(delay);
    sdk.setUserId.mockImplementation(delay);
    sdk.resetAnalyticsData.mockImplementation(async () => {
      await delay();
      sdkIdentity = "fresh";
    });
    sdk.logEvent.mockImplementation(() => { identities.push(sdkIdentity); });
    analytics.identifyAnalyticsUser("private_B");
    analytics.trackPageView("profile");
    await vi.advanceTimersByTimeAsync(9);
    expect(sdk.resetAnalyticsData).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10);
    analytics.trackPageView("profile");
    expect(identities).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    analytics.trackPageView("profile");
    expect(identities).toEqual(["fresh"]);
    expect(sdk.setUserId.mock.calls).toEqual([[null], [null]]);
  });

  it("cannot reactivate an old grant after withdrawal while the SDK is enabling it", async () => {
    vi.useFakeTimers();
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    let enabled = false;
    sdk.setConsent.mockImplementation(async ({ analytics }) => {
      if (analytics) await new Promise<void>(resolve => setTimeout(resolve, 5));
      enabled = analytics;
    });
    analytics.setAnalyticsConsent(grant);
    await vi.advanceTimersByTimeAsync(1);
    expect(sdk.setConsent).toHaveBeenLastCalledWith({ analytics: true, ads: false });
    analytics.setAnalyticsConsent({ ...grant, analytics: "denied" });
    await vi.runAllTimersAsync();
    analytics.trackPageView("home");
    expect(enabled).toBe(false);
    expect(sdk.logEvent).not.toHaveBeenCalled();
    expect(sdk.resetAnalyticsData).toHaveBeenCalledTimes(2);
  });

  it("skips superseded grants and reports a new grant only after the latest reset", async () => {
    vi.useFakeTimers();
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    sdk.resetAnalyticsData.mockImplementation(() => new Promise<void>(resolve => setTimeout(resolve, 5)));
    analytics.setAnalyticsConsent(grant);
    analytics.setAnalyticsConsent({ ...grant, analytics: "denied" });
    analytics.setAnalyticsConsent(grant);
    await vi.advanceTimersByTimeAsync(5);
    analytics.trackPageView("home");
    expect(sdk.logEvent).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(sdk.logEvent).toHaveBeenCalledExactlyOnceWith("legal_consent_updated", {
      surface: "mobile", analytics_consent: "granted", ad_consent: "denied"
    });
  });

  it.each(["setConsent", "setUserId", "resetAnalyticsData"] as const)(
    "blocks dispatch when %s rejects and recovers on a fresh reset",
    async method => {
      const sdk = installBridge();
      const analytics = await loadAnalytics();
      sdk[method].mockRejectedValueOnce(new Error("SDK unavailable"));
      analytics.setAnalyticsConsent(grant);
      await Promise.resolve();
      analytics.trackPageView("home");
      expect(sdk.logEvent).not.toHaveBeenCalled();
      analytics.resetAnalytics();
      analytics.trackPageView("profile");
      expect(sdk.logEvent).toHaveBeenCalledExactlyOnceWith("page_viewed", { surface: "mobile", route: "profile" });
    }
  );

  it("handles rejected logging promises without disabling the next account", async () => {
    const sdk = installBridge();
    const analytics = await loadAnalytics();
    analytics.restoreAnalyticsConsent(grant);
    analytics.identifyAnalyticsUser("private_A");
    sdk.logEvent.mockRejectedValueOnce(new Error("SDK unavailable"));
    analytics.trackPageView("home");
    analytics.identifyAnalyticsUser("private_B");
    await Promise.resolve();
    sdk.logEvent.mockRejectedValueOnce(new Error("SDK unavailable"));
    analytics.trackPageView("profile");
    await Promise.resolve();
    analytics.trackPageView("home");
    expect(sdk.logEvent.mock.calls.map(([, params]) => params.route)).toEqual(["home", "profile"]);
  });

  it("stays optional for a missing, incomplete or failing native SDK", async () => {
    const analytics = await loadAnalytics();
    analytics.setAnalyticsConsent(grant);
    analytics.identifyAnalyticsUser("private_A");
    const logEvent = vi.fn();
    vi.stubGlobal("illamhelpNativeAnalytics", { logEvent });
    analytics.resetAnalytics();
    analytics.trackPageView("profile");
    expect(logEvent).not.toHaveBeenCalled();
    const sdk = installBridge();
    sdk.resetAnalyticsData.mockImplementation(() => { throw new Error("SDK offline"); });
    analytics.restoreAnalyticsConsent(grant);
    analytics.trackPageView("home");
    expect(sdk.logEvent).not.toHaveBeenCalled();
  });
});
