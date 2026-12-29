// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcPage, rpcResponse } from "../../packages/media-client/test/fixture";
import { invitationReceipt } from "../../packages/shared-types/test/connection-fixture";

// Keep the screens, safety controls, pagers, REST and gRPC clients real. These
// host controls exercise callbacks, not device layout or render performance.
const platform = vi.hoisted(() => ({ OS: "ios" }));
const appEvents = vi.hoisted(() => ({ change: new Set(), blur: new Set() }));
vi.mock("react-native", () => ({
  Platform: platform, Keyboard: { dismiss() {} },
  StyleSheet: { create: styles => styles },
  Image: ({ source }) => h("span", { "data-image": source.uri }),
  Modal: ({ visible, children }) => visible ? h("div", { role: "dialog" }, children) : null,
  Pressable: ({ children, disabled, onPress }) => h("button", { disabled, onClick: onPress }, children),
  AppState: { addEventListener: (event, listener) => {
    appEvents[event].add(listener);
    return { remove: () => appEvents[event].delete(listener) };
  } },
  View: ({ children }) => h("div", null, children),
  Text: ({ children }) => h("span", null, children),
  ScrollView: ({ children }) => children
}));
vi.mock("react-native-paper", () => ({
  SegmentedButtons: ({ buttons, onValueChange }) => buttons.map(({ value, label }) =>
    h("button", { key: value, onClick: () => onValueChange(value) }, label))
}));
vi.mock("react-native-safe-area-context", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-crypto", () => ({ randomUUID: vi.fn(() => globalThis.crypto.randomUUID()) }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-video", () => ({ VideoView: () => null }));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}), useAppTheme: () => ({ colors: {} }) }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress, selected }) =>
    h("button", { disabled, onClick: onPress, "aria-pressed": selected }, label),
  Banner: ({ message, tone }) => h("span", { role: "alert", "data-tone": tone }, message),
  StatusLabel: ({ label }) => h("span", null, label),
  SectionCard: ({ children }) => children,
  CardSurface: ({ children }) => h("article", null, children),
  InputField: ({ label, value, onChangeText }) => h("input", {
    "aria-label": label, value, onChange: event => onChangeText(event.target.value)
  })
}));

const button = label => [...globalThis.document.querySelectorAll("button")].find(el => el.textContent === label);
const press = label => act(async () => button(label).click());
const fill = (label, value) => act(async () => {
  const field = globalThis.document.querySelector(`input[aria-label="${label}"]`);
  Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement.prototype, "value").set.call(field, value);
  field.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
});
const markets = [["Plumbing", 1], ["Painting", 10], ["Electrical", 25]];
const cursor = "next-page";
const page = (items, nextCursor = null) => Response.json({ items, nextCursor, limit: 20, recommendedAvailable: true });
const send = vi.fn();
let root;
const render = (Screen, props = {}) => act(async () => root.render(h(Screen, {
  active: true, user: { publicUserId: "viewer" }, accessToken: "viewer-token", onSessionInvalid: vi.fn(), ...props
})));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send);
  root = createRoot(globalThis.document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  send.mockReset();
});

describe.each([["ios", "localhost"], ["android", "10.0.2.2"]])("Native card growth on %s", (os, host) => {
  let JobsScreen, ConnectionsScreen, PublicProfileScreen, JobAddressPanel;
  beforeAll(async () => {
    // Both clients choose their platform endpoints at module initialisation.
    vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", undefined);
    vi.stubEnv("EXPO_PUBLIC_MEDIA_GRPC_WEB_URL", undefined);
    platform.OS = os;
    vi.resetModules();
    ({ JobsScreen } = await import("../src/screens/JobsScreen"));
    ({ JobAddressPanel } = await import("../src/JobAddressPanel"));
    ({ ConnectionsScreen } = await import("../src/screens/ConnectionsScreen"));
    ({ PublicProfileScreen } = await import("../src/screens/PublicProfileScreen"));
  });
  afterAll(() => { vi.unstubAllEnvs(); });

  function expectOnly(...paths) {
    expect(send.mock.calls.map(([url, request]) => [
      request.method ?? "GET", url, request.headers.get("Authorization")
    ]).sort()).toEqual(paths.map(path => ["GET", `http://${host}:4000/api${path}`, "Bearer viewer-token"]).sort());
    send.mockClear();
  }

  async function checkPages(items, action, more, path) {
    function expectCards(rows) {
      const cards = globalThis.document.querySelectorAll("article");
      expect([...cards].map(card => card.querySelector("span").textContent))
        .toEqual(rows.map(row => row.title ?? row.displayName));
    }
    const first = items.slice(0, 20);
    send.mockResolvedValueOnce(page(first, items.length > 20 ? cursor : null));
    await press(action);
    expectCards(first);
    expectOnly(path);
    if (items.length > 20) {
      send.mockResolvedValueOnce(page(items.slice(20)));
      await press(more);
      expectCards(items);
      expectOnly(path + "&cursor=" + cursor);
    }
    expect(button(more)).toBeUndefined();
    expect(globalThis.document.querySelector('[role="alert"]')).toBeNull();
  }

  it("TC-LNG-004-B uses only known recommendation reasons and keeps the sort contract unchanged", async () => {
    send.mockResolvedValueOnce(page([]));
    await render(JobsScreen);
    expectOnly("/jobs/discover");
    const job = {
      title: "Tap repair", category: "Plumbing", locationLabel: "Pune",
      createdAt: "2026-01-01T00:00:00Z", status: "posted", visibility: "public", action: "apply"
    };
    send.mockResolvedValueOnce(page([
      { ...job, id: "real", reason: { match: "trade", area: "پونے \u202e{count}" } },
      { ...job, id: "invalid", reason: { match: "private-marker" }, status: "private-status", visibility: "private-visibility" }
    ]));
    await press("Recommended");
    expectOnly("/jobs/discover?sort=recommended");
    const [valid, invalid] = globalThis.document.querySelectorAll("article");
    expect(valid.textContent).toContain("\u2068Matches your trade\u2069 · \u2068پونے {count}\u2069");
    expect(invalid.textContent).not.toContain("private-");
    expect(invalid.textContent).toContain("Status unavailable");
    expect(button("Recommended").getAttribute("aria-pressed")).toBe("true");
    send.mockResolvedValueOnce(page([]));
    await press("Newest");
    expectOnly("/jobs/discover?sort=newest");
    expect(button("Newest").getAttribute("aria-pressed")).toBe("true");
  });

  it("TC-LNG-004-E never shows a worker a shortlist flag or unknown status codes", async () => {
    const row = { createdAt: "2026-01-01T00:00:00Z", job: null };
    send.mockResolvedValueOnce(page([
      { ...row, id: "private", status: "shortlisted" },
      { ...row, id: "final", status: "cancelled" },
      { ...row, id: "unknown", status: "private-marker" }
    ]));
    await render(JobsScreen, { section: "applications" });
    expectOnly("/jobs/mine/applications");
    const [pending, final, unknown] = globalThis.document.querySelectorAll("article");
    expect(pending.textContent).toContain("\u2068Application submitted\u2069 · \u2068");
    expect(final.textContent).toContain("\u2068Job cancelled\u2069 · \u2068");
    expect(unknown.textContent).toContain("Status unavailable");
    expect(globalThis.document.body.textContent).not.toMatch(/shortlist|private-marker/i);
  });

  it("TC-LNG-004-E prevents reads on invalid native wording and retries only after restoration", async () => {
    const { jobNative } = await import("@illamhelp/shared-types/messages/jobNative");
    const value = jobNative.viewDetails;
    try {
      Reflect.deleteProperty(jobNative, "viewDetails");
      await render(JobsScreen);
      expect(button("Find jobs")).toBeUndefined();
      expect(send).not.toHaveBeenCalled();
    } finally {
      jobNative.viewDetails = value;
    }
    send.mockResolvedValueOnce(page([]));
    await press("Reload jobs");
    expectOnly("/jobs/discover");
    expect(button("Find jobs")).toBeDefined();
  });

  function jobDetails() {
    send.mockImplementation(async url => {
      switch (new URL(url).pathname) {
        case "/api/jobs/repair":
          return Response.json({
            id: "repair", seekerUserId: "owner", title: "Tap repair", category: "Plumbing",
            locationText: "Pune", description: "Fix a kitchen tap", visibility: "connections_only", status: "posted"
          });
        case "/api/jobs/repair/applications": return Response.json({ items: [], total: 0, nextCursor: null, limit: 20 });
        case "/api/profiles/owner": return Response.json({ displayName: "رضا \u202e{member}", serviceCategories: [] });
        default: throw new Error("private-marker");
      }
    });
  }

  const address = "Flat 99, Example Road";
  const assigned = {
    id: "repair", seekerUserId: "owner", title: "Tap repair", category: "Plumbing",
    locationText: "Pune", description: "Fix a kitchen tap", visibility: "public", status: "accepted",
    assignedProviderUserId: "viewer", acceptedApplicationId: "app"
  };
  const record = { id: "repair", applicationId: "app", address, shared: true, canShare: false, revision: "second" };

  it("TC-JOB-004-A shows the address only on an approved read, clears on blur and reloads after a conflict", async () => {
    let reads = 0;
    send.mockImplementation(async url => {
      switch (new URL(url).pathname) {
        case "/api/jobs/repair": return Response.json(assigned);
        case "/api/jobs/repair/address":
          if (++reads === 1) return Response.json({ ...record, address: null, shared: false });
          if (reads === 2) return Response.json(record);
          return Response.json({ message: "private marker" }, { status: 409 });
        default: throw new Error("private marker");
      }
    });
    await render(JobsScreen, { focusedJobId: "repair" });
    expect(reads).toBe(0);
    await press("View job address");
    expect(globalThis.document.body.textContent).toContain("isn’t shared with you");
    expect(globalThis.document.body.textContent).not.toContain(address);
    await press("View job address");
    expect(globalThis.document.body.textContent).toContain(address);
    expect(button("Stop sharing job address")).toBeUndefined();
    const options = send.mock.calls.find(([url]) => url.endsWith("/address"))[1];
    expect(options.headers.get("Cache-Control")).toBe("no-store");
    expect(options.cache).toBe("no-store");
    await act(async () => {
      for (const notify of appEvents[os === "android" ? "blur" : "change"]) notify("inactive");
    });
    expect(globalThis.document.body.textContent).not.toContain(address);
    await press("View job address");
    expect(globalThis.document.body.textContent).toContain("Address access may have changed");
    expect(globalThis.document.body.textContent).not.toContain("private marker");
    expect(send.mock.calls.filter(([url]) => url.endsWith("/jobs/repair"))).toHaveLength(2);
  });

  it("TC-JOB-004-A requires the owner to review the recipient, address and job before a revision-bound change", async () => {
    const privateState = { ...record, canShare: true, shared: false, revision: "first" };
    send.mockResolvedValueOnce(Response.json(privateState))
      .mockResolvedValueOnce(Response.json({ ...record, canShare: true }))
      .mockResolvedValueOnce(Response.json({ ...privateState, revision: "third" }));
    await render(JobAddressPanel, { job: { ...assigned, locationText: address }, viewer: "owner" });
    expect(send).not.toHaveBeenCalled();
    await press("Review job address");
    for (const value of [address, assigned.title, assigned.assignedProviderUserId]) {
      expect(globalThis.document.body.textContent).toContain(value);
    }
    await press("Share job address");
    await press("Stop sharing job address");
    expect(button("Share job address")).toBeTruthy();
    for (const [index, shared, revision] of [[1, true, "first"], [2, false, "second"]]) {
      const [url, request] = send.mock.calls[index];
      expect(url).toMatch(/\/jobs\/repair\/address$/);
      expect(request.method).toBe("POST");
      expect(request.headers.get("Idempotency-Key")).toBeTruthy();
      expect(JSON.parse(request.body)).toEqual({ applicationId: "app", shared, revision });
    }
  });

  it("TC-APP-008-A refreshes a denied start and restores the control only after re-verification", async () => {
    let paused = false;
    let attempts = 0;
    send.mockImplementation(async url => {
      switch (new URL(url).pathname) {
        case "/api/jobs/repair":
          return Response.json({
            id: "repair", seekerUserId: "owner", title: "Tap repair", category: "Plumbing",
            locationText: "Pune", description: "Fix a kitchen tap", visibility: "public", status: "accepted",
            assignedProviderUserId: "viewer", acceptedApplicationId: "app", bookingPaused: paused
          });
        case "/api/jobs/repair/booking/start":
          attempts++;
          paused = true;
          return Response.json({ code: "WORKER_VERIFICATION_REQUIRED", message: "private-marker" }, { status: 409 });
        case "/api/profiles/owner": return Response.json({ displayName: "Owner", serviceCategories: [] });
        default: throw new Error("private-marker");
      }
    });
    await render(JobsScreen, { focusedJobId: "repair" });
    await press("Start job");
    expect(button("Start job")).toBeUndefined();
    expect(button("Review cancellation")).toBeDefined();
    expect(globalThis.document.body.textContent).toContain("Open Verify");
    expect(globalThis.document.body.textContent).not.toMatch(/private-marker|Job started/);
    paused = false;
    await press("Refresh job details");
    expect(button("Start job")).toBeDefined();
    expect(globalThis.document.body.textContent).not.toContain("Open Verify");
    expect(attempts).toBe(1);
  });

  it("TC-LNG-004-E isolates member names and preserves the private application text across a failed attempt", async () => {
    jobDetails();
    await render(JobsScreen, { focusedJobId: "repair" });
    const { body } = globalThis.document;
    expect(body.textContent).toContain("Posted by: \u2068رضا {member}\u2069");
    expect(body.textContent).toContain("Visibility: \u2068Connections only\u2069");
    await press("Apply for job");
    expect(body.textContent).toContain("You can apply now.");
    expect(body.textContent).toContain("Submit it privately in Verify.");
    const note = "नमस्ते {count}";
    await fill("Message to the job poster (optional)", note);
    send.mockClear();
    send.mockResolvedValueOnce(Response.json({ message: "private-marker" }, { status: 422 }));
    await press("Submit application");
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(new URL(url).pathname).toBe("/api/jobs/repair/apply");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ message: note });
    expect(body.textContent).toContain("Check the details you entered and try again.");
    expect(body.textContent).not.toContain("private-marker");
    expect(body.querySelector("input").value).toBe(note);
    send.mockResolvedValueOnce(Response.json({ id: "mine", jobId: "repair", status: "applied" }));
    await press("Submit application");
    expect(body.textContent).toContain("Application submitted.");
    expect(button("Withdraw application")).toBeDefined();
  });

  it.each(["before submit", "during key creation"])("TC-LNG-004-E discards stale drafts when job instructions change %s", async phase => {
    const { jobCommon } = await import("@illamhelp/shared-types/messages/jobCommon");
    const { jobNative } = await import("@illamhelp/shared-types/messages/jobNative");
    const { memberCommands } = await import("@illamhelp/shared-types");
    const { randomUUID } = await import("expo-crypto");
    jobDetails();
    await render(JobsScreen, { focusedJobId: "repair" });
    await press("Apply for job");
    await fill("Message to the job poster (optional)", "Unsent note");
    send.mockClear();
    const label = jobCommon.submit;
    const applying = jobNative.applying;
    try {
      if (phase === "before submit") jobCommon.submit = "private-marker";
      else randomUUID.mockImplementationOnce(() => {
        jobNative.applying = "private-marker";
        return globalThis.crypto.randomUUID();
      });
      await press(label);
      expect(send).not.toHaveBeenCalled();
      expect(globalThis.document.body.textContent).not.toContain("private-marker");
      expect(globalThis.document.querySelector("input")).toBeNull();
    } finally {
      jobCommon.submit = label;
      jobNative.applying = applying;
      memberCommands.clear();
    }
    await press("Reload jobs");
    expect(button("Submit application")).toBeUndefined();
    await press("Apply for job");
    expect(globalThis.document.querySelector("input").value).toBe("");
    expect(send.mock.calls.some(([url]) => new URL(url).pathname.endsWith("/apply"))).toBe(false);
  });

  describe("TC-PPL-006-A connection request results", () => {
    const invitation = invitationReceipt("viewer", "sam");
    const accepted = invitationReceipt("viewer", "sam", "accepted");
    const closed = invitationReceipt("viewer", "sam", "declined");
    const results = [
      [invitation, "Request pending", "Your connection request is pending.", "requested"],
      [{ ...invitation, requestedByUserId: "sam" }, "Request received", "This member has already invited you to connect.", "respond"],
      [accepted, "Connected", "You’re already connected.", "connected"]
    ];
    const banner = () => globalThis.document.querySelector('[role="alert"]');
    const requests = () => send.mock.calls.filter(([url]) => url.endsWith("/connections/request"));
    const profileReply = (userId, shared = false) => Response.json({
      userId, displayName: userId, serviceCategories: [], visibility: { phone: shared },
      contact: { phone: "private-marker", phoneMasked: "masked" }
    });
    const open = (targetUserId, props = {}) => {
      send.mockResolvedValueOnce(profileReply(targetUserId)).mockResolvedValueOnce(rpcPage(20));
      return render(PublicProfileScreen, { targetUserId, ...props });
    };

    // One approved profile image, a signed URL and a continuation.
    function photoPage() {
      const url = [...new TextEncoder().encode("https://media.test/private-photo")];
      const image = [10, 1, 97, 40, 1, 48, 1, 72, 5, 98, url.length, ...url];
      return rpcResponse([10, image.length, ...image, 16, 20, 26, 1, 98]);
    }
    async function openShared(onSessionInvalid = vi.fn()) {
      send.mockResolvedValueOnce(profileReply("sam", true)).mockResolvedValueOnce(photoPage());
      await render(PublicProfileScreen, { targetUserId: "sam", onSessionInvalid });
      expect(globalThis.document.body.textContent).toContain("private-marker");
      await press("Open full size");
      expect(globalThis.document.querySelector('[role="dialog"] [data-image]')).toBeTruthy();
    }
    function expectProfileCleared() {
      expect(banner().dataset.tone).toBe("error");
      expect(globalThis.document.body.textContent).not.toMatch(/private-marker|Member ID: sam|already connected|Loading profile/);
      expect(globalThis.document.querySelector('[role="dialog"], [data-image]')).toBeNull();
      expect(button("Load more media")).toBeUndefined();
      expect(button("Send connection request")).toBeUndefined();
      expect(button("Connected")).toBeUndefined();
    }

    it.each([401, 403, 404, 410])("TC-PPL-009-A drops the open photo and private contact on invitation %i despite a late media page", async status => {
      const onSessionInvalid = vi.fn();
      await openShared(onSessionInvalid);
      let finish;
      send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(Response.json({ message: "private-marker" }, { status }));
      await press("Load more media");
      await press("Send connection request");
      expectProfileCleared();
      expect(onSessionInvalid).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
      await act(async () => finish(photoPage()));
      expectProfileCleared();
    });

    it.each(["7", "5", "16"])("TC-PPL-009-A removes a confirmed connection and shared details on gallery continuation refusal %s", async status => {
      const onSessionInvalid = vi.fn();
      await openShared(onSessionInvalid);
      send.mockResolvedValueOnce(Response.json(accepted, { status: 201 }))
        .mockResolvedValueOnce(rpcResponse([], status));
      await press("Send connection request");
      expect(button("Connected").disabled).toBe(true);
      await press("Load more media");
      expectProfileCleared();
      expect(onSessionInvalid).toHaveBeenCalledTimes(status === "16" ? 1 : 0);
    });

    it("TC-PPL-009-A ignores an older invitation confirmation after gallery access is revoked", async () => {
      await openShared();
      let finish;
      send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(rpcResponse([], "7"));
      await press("Send connection request");
      await press("Load more media");
      expectProfileCleared();
      await act(async () => finish(Response.json(accepted, { status: 201 })));
      expectProfileCleared();
    });

    it("TC-PPL-009-A drops a prior contact grant on first gallery refusal", async () => {
      send.mockResolvedValueOnce(profileReply("sam", true)).mockResolvedValueOnce(rpcResponse([], "7"));
      await render(PublicProfileScreen, { targetUserId: "sam" });
      expectProfileCleared();
    });

    it("preserves an unrelated member’s public profile and pending invitation on ordinary first gallery denial", async () => {
      let finishGallery, finishRequest;
      send.mockResolvedValueOnce(profileReply("sam"))
        .mockImplementationOnce(() => new Promise(resolve => { finishGallery = resolve; }))
        .mockImplementationOnce(() => new Promise(resolve => { finishRequest = resolve; }));
      await render(PublicProfileScreen, { targetUserId: "Sam" });
      await press("Send connection request");
      expect(JSON.parse(requests()[0][1].body)).toEqual({ targetUserId: "sam" });
      await act(async () => finishGallery(rpcResponse([], "7")));
      expect(globalThis.document.querySelector('[data-tone="info"]')?.textContent)
        .toBe("Connect with this member to see their approved photos and videos.");
      expect(globalThis.document.querySelector('[data-tone="error"]')).toBeNull();
      expect(button("Sending request…").disabled).toBe(true);
      await act(async () => finishRequest(Response.json(invitation, { status: 201 })));
      expect(button("Request pending").disabled).toBe(true);
      expect(globalThis.document.querySelector('[data-tone="info"]')?.textContent)
        .toBe("Only connections can see approved photos and videos.");
      expect(globalThis.document.body.textContent).toContain("Phone · masked");
      expect(globalThis.document.body.textContent).not.toContain("private-marker");
    });

    async function openInline(onSessionInvalid) {
      const row = { ...accepted, requestedAt: "2026-01-01T00:00:00Z",
        displayName: "Sam", serviceCategories: [] };
      send.mockImplementation(async url => page(url.endsWith("/people/accepted") ? [row] : []));
      await render(ConnectionsScreen, { onSessionInvalid });
      send.mockResolvedValueOnce(photoPage());
      await press("View profile media");
      await press("Open full size");
      expect(globalThis.document.querySelector('[role="dialog"] [data-image]')).toBeTruthy();
    }

    it.each(["7", "5", "16"])("TC-PPL-009-A closes inline media before token revalidation and handles refusal %s", async status => {
      const onSessionInvalid = vi.fn();
      await openInline(onSessionInvalid);
      let finish;
      send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      await render(ConnectionsScreen, { accessToken: "renewed", onSessionInvalid });
      expect(globalThis.document.querySelector('[role="dialog"], [data-image]')).toBeNull();
      expect(globalThis.document.body.textContent).toContain("Loading photos and videos");
      await act(async () => finish(rpcResponse([], status)));
      expect(banner().dataset.tone).toBe("error");
      expect(globalThis.document.body.textContent).not.toContain("No approved profile media yet.");
      expect(globalThis.document.querySelector('[role="dialog"], [data-image]')).toBeNull();
      expect(onSessionInvalid).toHaveBeenCalledTimes(status === "16" ? 1 : 0);
      if (status !== "16") {
        send.mockResolvedValueOnce(photoPage());
        await press("Retry loading media");
        expect(send.mock.calls.at(-1)[1].headers.Authorization).toBe("Bearer renewed");
        expect(banner()).toBeNull();
        expect(button("Open full size")).toBeDefined();
        expect(globalThis.document.querySelector('[role="dialog"]')).toBeNull();
      }
    });

    it("TC-PPL-009-A ignores old inline photos after backgrounding and losing access", async () => {
      await openInline(vi.fn());
      const change = state => act(async () => {
        for (const notify of appEvents.change) notify(state);
      });
      await change("background");
      expect(globalThis.document.querySelector('[role="dialog"], [data-image]')).toBeNull();
      let finish;
      send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(rpcResponse([], "7"));
      await change("active");
      await change("inactive");
      await change("active");
      expect(banner().dataset.tone).toBe("error");
      await act(async () => finish(photoPage()));
      expect(globalThis.document.querySelector('[role="dialog"], [data-image]')).toBeNull();
      expect(banner().dataset.tone).toBe("error");
    });

    it.each(results)("reflects %s on the profile without granting access", async (row, label, message) => {
      await open("sam");
      expect(banner()).toBeNull();
      send.mockResolvedValueOnce(Response.json(row, { status: 201 }));
      await press("Send connection request");
      expect(banner().textContent).toBe(message);
      expect(banner().dataset.tone).toBe("success");
      expect(button(label).disabled).toBe(true);
      await press(label);
      expect(globalThis.document.body.textContent).toContain("Review your requests and connections in People.");
      expect(globalThis.document.body.textContent).not.toMatch(/private-marker|Send a connection request|Request sent/);
      expect(send).toHaveBeenCalledTimes(3);
      expect(JSON.parse(requests()[0][1].body)).toEqual({ targetUserId: "sam" });
    });

    it.each(results)("reports the same result in People and refreshes the directory for %s", async (row, _label, message, action) => {
      send.mockImplementation(async url => {
        if (url.endsWith("/connections/request")) return Response.json(row, { status: 201 });
        if (url.includes("/people/members")) return page([{
          userId: "sam", displayName: "Sam", serviceCategories: [], invitationId: row.invitationId,
          action: requests().length ? action : "connect"
        }]);
        return page([]);
      });
      await render(ConnectionsScreen);
      await fill("Find a person", "sam");
      await press("Search people");
      await press("Send request");
      expect(banner().textContent).toBe(message);
      expect(button("Send request")).toBeUndefined();
      expect(requests()).toHaveLength(1);
      if (action === "respond") expect(button("Accept request")).toBeDefined();
    });

    it.each(["profile", "session"])("refreshes People without publishing a late reply after a %s change", async change => {
      let finish;
      let connected = false;
      const onSessionInvalid = vi.fn();
      send.mockImplementation(async url => {
        if (url.endsWith("/connections/request")) return new Promise(resolve => { finish = resolve; });
        if (url.includes("/people/members")) return page([{
          userId: "sam", displayName: "Sam", serviceCategories: [], action: connected ? "connected" : "connect"
        }]);
        return page([]);
      });
      await render(ConnectionsScreen, { onSessionInvalid });
      await fill("Find a person", "sam");
      await press("Search people");
      await press("Send request");
      expect(button("Send request").disabled).toBe(true);
      if (change === "profile") {
        await render(ConnectionsScreen, { onSessionInvalid, active: false });
        await render(ConnectionsScreen, { onSessionInvalid });
      } else {
        await render(ConnectionsScreen, { onSessionInvalid, accessToken: "renewed" });
      }
      connected = true;
      await act(async () => finish(change === "profile" ? Response.json(invitation, { status: 201 }) : new Response(null, { status: 401 })));
      expect(onSessionInvalid).not.toHaveBeenCalled();
      expect(banner()).toBeNull();
      expect(globalThis.document.body.textContent).toContain("Connected");
      expect(button("Send request")).toBeUndefined();
      const latest = send.mock.calls.filter(([url]) => url.includes("/people/members")).at(-1);
      expect(latest[1].headers.get("Authorization")).toBe(change === "profile" ? "Bearer viewer-token" : "Bearer renewed");
    });

    it("requires a fresh profile after refusal and reports a declined replay without suggesting another send", async () => {
      await open("sam");
      send.mockResolvedValueOnce(Response.json({ message: "private-marker" }, { status: 403 }))
        .mockResolvedValueOnce(profileReply("sam"))
        .mockResolvedValueOnce(rpcPage(20))
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(Response.json(closed, { status: 201 }));
      await press("Send connection request");
      expectProfileCleared();
      expect(banner().textContent).toContain("don’t have permission");
      await press("Refresh profile");
      await press("Send connection request");
      expect(banner().dataset.tone).toBe("error");
      expect(banner().textContent).toContain("Couldn’t confirm this connection");
      await press("Send connection request");
      expect(banner().dataset.tone).toBe("info");
      expect(banner().textContent).toBe("This connection request is no longer pending.");
      expect(button("Request closed").disabled).toBe(true);
      await press("Request closed");
      expect(requests()).toHaveLength(3);
      const keys = requests().map(([, init]) => init.headers.get("Idempotency-Key"));
      expect(keys[1]).toBeTruthy();
      expect(keys[2]).toBe(keys[1]);
      expect(globalThis.document.body.textContent).not.toContain("private-marker");
    });

    it.each(["profile", "session"])("ignores double taps and a late reply after a %s change", async change => {
      const onSessionInvalid = vi.fn();
      await open("sam", { onSessionInvalid });
      let finish;
      send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      await act(async () => {
        const control = button("Send connection request");
        control.click();
        control.click();
      });
      expect(requests()).toHaveLength(1);
      expect(button("Sending request…").disabled).toBe(true);
      if (change === "profile") await open("alex", { onSessionInvalid });
      else await open("sam", { onSessionInvalid, accessToken: "refreshed" });
      await act(async () => finish(change === "profile" ? Response.json(invitation, { status: 201 }) : new Response(null, { status: 401 })));
      expect(onSessionInvalid).not.toHaveBeenCalled();
      expect(banner()).toBeNull();
      expect(button("Send connection request").disabled).toBe(false);
    });

    it("does not offer a request on the viewer’s own profile", async () => {
      await open("viewer");
      expect(button("Send connection request")).toBeUndefined();
      expect(requests()).toHaveLength(0);
    });
  });

  describe.each(markets)("%s · %i cards", (trade, count) => {
    it("TC-NFR-007-A Discover uses one read per Newest and Recommended page", async () => {
      const items = Array.from({ length: count }, (_, index) => ({
        id: "job-" + index, title: "Repair " + index, category: trade, locationLabel: "Pune",
        status: "posted", action: "apply", visibility: "public", createdAt: "2026-01-01T00:00:00Z"
      }));
      send.mockResolvedValueOnce(page([]));
      await render(JobsScreen);
      expectOnly("/jobs/discover");
      await fill("Trade", trade);
      await fill("City or district", "Pune");
      const filters = "category=" + trade + "&area=Pune";
      await checkPages(items, "Find jobs", "Load more jobs", "/jobs/discover?" + filters);
      // A different order proves the screen replaced its previous search.
      await checkPages([...items].reverse(), "Recommended", "Load more jobs", "/jobs/discover?sort=recommended&" + filters);
    });

    it("TC-NFR-007-A People uses one read per worker search page", async () => {
      const items = Array.from({ length: count }, (_, index) => ({
        userId: "worker-" + index, displayName: "Worker " + index, action: "connect",
        invitationId: null, serviceCategories: [trade], locationLabel: "Pune"
      }));
      for (let i = 0; i < 3; i++) send.mockResolvedValueOnce(page([]));
      await render(ConnectionsScreen);
      expectOnly("/people/incoming", "/people/sent", "/people/accepted");
      await press("Worker directory");
      await fill("Service offered", trade);
      await fill("City or area (optional)", "Pune");
      await checkPages(items, "Find workers", "Show more matches", "/people/workers?q=" + trade + "&area=Pune");
    });
  });
});
