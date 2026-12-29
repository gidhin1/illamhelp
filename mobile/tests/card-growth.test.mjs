// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Keep the screens, safety controls, pagers, REST and gRPC clients real. These
// host controls exercise callbacks, not device layout or render performance.
const platform = vi.hoisted(() => ({ OS: "ios" }));
const appEvents = vi.hoisted(() => ({ change: new Set(), blur: new Set() }));
vi.mock("react-native", () => ({
  Platform: platform, Keyboard: { dismiss() {} },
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
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress, selected }) =>
    h("button", { disabled, onClick: onPress, "aria-pressed": selected }, label),
  Banner: ({ message }) => h("span", { role: "alert" }, message),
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
  let JobsScreen, ConnectionsScreen, JobAddressPanel;
  beforeAll(async () => {
    // Both clients choose their platform endpoints at module initialisation.
    vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", undefined);
    vi.stubEnv("EXPO_PUBLIC_MEDIA_GRPC_WEB_URL", undefined);
    platform.OS = os;
    vi.resetModules();
    ({ JobsScreen } = await import("../src/screens/JobsScreen"));
    ({ JobAddressPanel } = await import("../src/JobAddressPanel"));
    ({ ConnectionsScreen } = await import("../src/screens/ConnectionsScreen"));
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
