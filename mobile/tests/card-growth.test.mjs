// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Keep the screens, safety controls, pagers, REST and gRPC clients real. These
// host controls exercise callbacks, not device layout or render performance.
const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({
  Platform: platform, Keyboard: { dismiss() {} },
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
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-video", () => ({ VideoView: () => null }));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label),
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
const render = Screen => act(async () => root.render(h(Screen, {
  active: true, user: { publicUserId: "viewer" }, accessToken: "viewer-token", onSessionInvalid: vi.fn()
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
  let JobsScreen, ConnectionsScreen;
  beforeAll(async () => {
    // Both clients choose their platform endpoints at module initialisation.
    vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", undefined);
    vi.stubEnv("EXPO_PUBLIC_MEDIA_GRPC_WEB_URL", undefined);
    platform.OS = os;
    vi.resetModules();
    ({ JobsScreen } = await import("../src/screens/JobsScreen"));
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
