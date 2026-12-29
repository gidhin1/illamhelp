// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { document, Storage } = globalThis;

// Keep storage across cold starts but rebuild the actual store, hooks, controls
// and analytics bridge. Native rendering primitives only expose text and taps.
const device = vi.hoisted(() => ({
  platform: { OS: "ios" },
  wrap: ({ children }) => children,
  read: vi.fn(), write: vi.fn(), remove: vi.fn(),
  getFlag: vi.fn(), mark: vi.fn(), clearFlag: vi.fn()
}));
vi.mock("react-native", () => ({
  Platform: device.platform, View: device.wrap, ScrollView: device.wrap, Text: device.wrap,
  StyleSheet: { create: styles => styles }
}));
vi.mock("expo-file-system", () => ({
  documentDirectory: "file:///documents/",
  getInfoAsync: async () => ({ exists: true }),
  readAsStringAsync: device.read, writeAsStringAsync: device.write, deleteAsync: device.remove
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: device.getFlag, setItemAsync: device.mark, deleteItemAsync: device.clearFlag
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../src/components", () => ({
  SectionCard: device.wrap,
  Banner: ({ message }) => message,
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label)
}));
vi.mock("../src/AccountDeletionCard", () => ({ AccountDeletionCard: () => null }));
vi.mock("../src/theme-context", () => ({
  useThemePreference: () => ({ preference: "light" }),
  useAppStyles: () => ({}), useAppTheme: () => ({ colors: {} })
}));

const sdk = { logEvent: vi.fn(), setConsent: vi.fn(), resetAnalyticsData: vi.fn() };
const grant = { analytics: "granted", ads: "denied", updatedAt: "2026-06-15T00:00:00Z" };
const key = "illamhelp.analyticsConsent";
const flagKey = "illamhelp.analyticsWithdrawal";
const button = label => [...document.querySelectorAll("button")].find(node => node.textContent === label);
const press = label => act(async () => { button(label).click(); });
let saved, flag, root;

async function boot(screen = "settings") {
  if (root) await act(async () => root.unmount());
  vi.resetModules();
  const { SettingsScreen } = await import("../src/screens/SettingsScreen");
  const { AnalyticsConsentBanner } = await import("../src/AnalyticsConsentBanner");
  root = createRoot(document.body);
  await act(async () => root.render(h(screen === "settings" ? SettingsScreen : AnalyticsConsentBanner)));
  return import("../src/analytics");
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("illamhelpNativeAnalytics", sdk);
  device.platform.OS = "ios";
  saved = JSON.stringify(grant);
  flag = null;
  device.read.mockImplementation(async () => saved);
  device.write.mockImplementation(async (_, text) => { saved = text; });
  device.remove.mockImplementation(async () => { saved = null; });
  device.getFlag.mockImplementation(async () => flag);
  device.mark.mockImplementation(async (_, value) => { flag = value; });
  device.clearFlag.mockImplementation(async () => { flag = null; });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  null, "{", JSON.stringify({ analytics: "granted" }),
  JSON.stringify({ ...grant, ads: "granted" }), JSON.stringify({ ...grant, updatedAt: "2026-02-30T00:00:00Z" })
])("TC-ANA-001-A rejects an absent or damaged choice %s", async raw => {
  saved = raw;
  const analytics = await boot("banner");
  analytics.trackPageView("home");
  expect(button("Allow analytics")).toBeDefined();
  expect(button("Decline analytics")).toBeDefined();
  expect(sdk.logEvent).not.toHaveBeenCalled();
  expect(sdk.setConsent).not.toHaveBeenCalledWith({ analytics: true, ads: false });
});

it.each(["ios", "android"])("TC-DAT-005-A on %s deletes a stale grant when saving off fails", async platform => {
  device.platform.OS = platform;
  const analytics = await boot();
  analytics.trackPageView("home");
  expect(sdk.logEvent).toHaveBeenCalledOnce();
  device.write.mockRejectedValueOnce(new Error("Full"));
  await press("Turn off analytics");
  expect(device.remove).toHaveBeenCalledExactlyOnceWith("file:///documents/" + key + ".json", { idempotent: true });
  expect(device.mark).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Analytics off");
  analytics.trackPageView("profile");
  const restarted = await boot("banner");
  restarted.trackPageView("home");
  expect(button("Decline analytics")).toBeDefined();
  expect(sdk.logEvent).toHaveBeenCalledOnce();
});

it.each(["ios", "android"])("TC-DAT-005-A on %s stops a saved grant returning after both writes fail", async platform => {
  device.platform.OS = platform;
  await boot();
  device.write.mockRejectedValueOnce(new Error("Full"));
  device.remove.mockRejectedValueOnce(new Error("Read only"));
  await press("Turn off analytics");
  expect(device.mark).toHaveBeenCalledExactlyOnceWith(flagKey, "denied");
  expect(saved).toBe(JSON.stringify(grant));
  expect(button("Turn on analytics")).toBeUndefined();
  expect(button("Retry saving")).toBeDefined();

  const restarted = await boot("banner");
  expect(device.read).toHaveBeenCalledOnce();
  expect(button("Allow analytics")).toBeUndefined();
  const { saveAnalyticsPreference } = await import("../src/analytics-preference");
  await act(() => saveAnalyticsPreference(true));
  restarted.trackPageView("profile");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  device.clearFlag.mockRejectedValueOnce(new Error("Locked"));
  await press("Retry saving");
  expect(JSON.parse(saved).analytics).toBe("denied");
  expect(flag).toBe("denied");
  // A native delete can resolve even though the marker remains.
  device.clearFlag.mockResolvedValueOnce(undefined);
  await press("Retry saving");
  expect(button("Retry saving")).toBeDefined();
  expect(button("Check again")).toBeUndefined();
  expect(flag).toBe("denied");
  await press("Retry saving");
  expect(flag).toBeNull();
  expect(button("Retry saving")).toBeUndefined();
  expect(sdk.logEvent).not.toHaveBeenCalled();

  await boot();
  await press("Turn on analytics");
  expect(JSON.parse(saved).analytics).toBe("granted");
  const allowed = await boot();
  allowed.trackPageView("home");
  expect(sdk.logEvent.mock.calls.map(([name]) => name)).toEqual(["legal_consent_updated", "page_viewed"]);
});

it.each(["ios", "android"])("TC-DAT-005-A on %s can explicitly decline when secure storage is unavailable", async platform => {
  device.platform.OS = platform;
  device.getFlag.mockRejectedValueOnce(new Error("Locked"));
  const analytics = await boot();
  analytics.trackPageView("home");
  expect(device.read).not.toHaveBeenCalled();
  expect(button("Turn on analytics")).toBeUndefined();
  expect(button("Retry saving")).toBeUndefined();
  expect(sdk.logEvent).not.toHaveBeenCalled();
  device.getFlag.mockRejectedValueOnce(new Error("Still locked"));
  await press("Keep analytics off");
  expect(JSON.parse(saved).analytics).toBe("denied");
  expect(button("Check again")).toBeUndefined();
  await press("Retry saving");
  expect(button("Retry saving")).toBeUndefined();
  expect(sdk.logEvent).not.toHaveBeenCalled();
});

it.each(["settings", "banner"])("TC-DAT-005-A rechecks a failed read in %s without changing the saved receipt", async screen => {
  device.getFlag.mockRejectedValueOnce(new Error("Locked"));
  const analytics = await boot(screen);
  const { saveAnalyticsPreference } = await import("../src/analytics-preference");
  expect(button("Retry saving")).toBeUndefined();
  await act(() => saveAnalyticsPreference(true));
  device.getFlag.mockRejectedValueOnce(new Error("Locked"));
  await press("Check again");
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  expect(device.read).not.toHaveBeenCalled();
  await press("Check again");
  expect(device.read).toHaveBeenCalledOnce();
  expect(button("Check again")).toBeUndefined();
  expect(device.write).not.toHaveBeenCalled();
  expect(device.clearFlag).not.toHaveBeenCalled();
  expect(device.remove).not.toHaveBeenCalled();
  expect(saved).toBe(JSON.stringify(grant));
  analytics.trackPageView("home");
  expect(sdk.logEvent.mock.calls.map(([name]) => name)).toEqual(["page_viewed"]);
});

it("TC-DAT-005-A a marker found on recheck still blocks the old grant", async () => {
  flag = "denied";
  device.getFlag.mockRejectedValueOnce(new Error("Locked"));
  const analytics = await boot("banner");
  await press("Check again");
  expect(button("Retry saving")).toBeDefined();
  expect(button("Check again")).toBeUndefined();
  expect(device.read).not.toHaveBeenCalled();
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  expect(flag).toBe("denied");
});

it.each(["marker", "receipt"])("TC-DAT-005-A a refusal wins over a delayed %s read", async stage => {
  device.getFlag.mockRejectedValueOnce(new Error("Locked"));
  const analytics = await boot("banner");
  let finish;
  const delayed = stage === "marker" ? device.getFlag : device.read;
  delayed.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { retryAnalyticsRead, saveAnalyticsPreference } = await import("../src/analytics-preference");
  await act(async () => {
    const pending = retryAnalyticsRead();
    await retryAnalyticsRead();
    await saveAnalyticsPreference(false);
    finish(stage === "marker" ? null : JSON.stringify(grant));
    await pending;
  });
  expect(device.getFlag).toHaveBeenCalledTimes(3);
  expect(device.write).toHaveBeenCalledOnce();
  expect(JSON.parse(saved).analytics).toBe("denied");
  expect(button("Retry saving")).toBeUndefined();
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  expect(sdk.setConsent).not.toHaveBeenCalledWith({ analytics: true, ads: false });
});

it("TC-DAT-005-A declines in memory and warns when every store is unavailable", async () => {
  const analytics = await boot();
  device.write.mockRejectedValueOnce(new Error("Full"));
  device.remove.mockRejectedValueOnce(new Error("Read only"));
  device.mark.mockRejectedValueOnce(new Error("Locked"));
  await press("Turn off analytics");
  expect(document.body.textContent).toContain("may reset");
  expect(button("Turn on analytics")).toBeUndefined();
  expect(JSON.parse(saved).analytics).toBe("granted");
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  await press("Retry saving");
  analytics.trackPageView("home");
  expect(JSON.parse(saved).analytics).toBe("denied");
  expect(sdk.logEvent).not.toHaveBeenCalled();
});

it("TC-ANA-001-A keeps an explicit decline available in Settings without a second prompt", async () => {
  saved = null;
  await boot();
  await press("Decline analytics");
  expect(button("Decline analytics")).toBeUndefined();
  expect(button("Turn on analytics")).toBeDefined();
  const restarted = await boot("banner");
  restarted.trackPageView("home");
  expect(button("Allow analytics")).toBeUndefined();
  expect(JSON.parse(saved)).toMatchObject({ analytics: "denied", ads: "denied" });
  expect(sdk.logEvent).not.toHaveBeenCalled();
});

it("TC-DAT-005-A does not grant until a successful save and closes dispatch while withdrawal is pending", async () => {
  saved = null;
  const analytics = await boot();
  device.write.mockRejectedValueOnce(new Error("Full"));
  await press("Turn on analytics");
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("couldn’t save");
  await press("Turn on analytics");
  let finish;
  device.write.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await press("Turn off analytics");
  expect(button("Turn on analytics").disabled).toBe(true);
  analytics.trackPageView("home");
  expect(sdk.logEvent.mock.calls.map(([name]) => name)).toEqual(["legal_consent_updated"]);
  await act(async () => { finish(); });
});

it("TC-DAT-005-A clears Expo Web storage without using a native secure store", async () => {
  device.platform.OS = "web";
  globalThis.localStorage.setItem(key, JSON.stringify(grant));
  await boot();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("Full"); });
  await press("Turn off analytics");
  expect(globalThis.localStorage.getItem(key)).toBeNull();
  expect(device.getFlag).not.toHaveBeenCalled();
  expect(device.mark).not.toHaveBeenCalled();
});

const allowed = JSON.stringify(grant);
const declined = JSON.stringify({ ...grant, analytics: "denied" });
function notifyStorage(newValue, changedKey = key, storageArea = globalThis.localStorage) {
  globalThis.dispatchEvent(new globalThis.StorageEvent("storage", { key: changedKey, newValue, storageArea }));
}

it("TC-ANA-001-A mirrors another Expo Web tab's withdrawal, regrant and storage clear", async () => {
  device.platform.OS = "web";
  globalThis.localStorage.setItem(key, allowed);
  const analytics = await boot();
  await act(async () => {
    globalThis.localStorage.setItem(key, declined);
    notifyStorage(declined);
    analytics.trackPageView("home");
  });
  expect(button("Turn on analytics")).toBeDefined();
  expect(sdk.logEvent).not.toHaveBeenCalled();
  await act(async () => {
    globalThis.localStorage.setItem(key, allowed);
    notifyStorage(allowed);
  });
  expect(button("Turn off analytics")).toBeDefined();
  analytics.trackPageView("profile");
  await act(async () => {
    globalThis.localStorage.clear();
    notifyStorage(null, null);
    analytics.trackPageView("home");
  });
  expect(button("Decline analytics")).toBeDefined();
  expect(sdk.logEvent).toHaveBeenCalledExactlyOnceWith("page_viewed", { surface: "mobile", route: "profile" });
});

it("TC-ANA-005-A drops pre-withdrawal callbacks even when a regrant beats the storage event", async () => {
  device.platform.OS = "web";
  globalThis.localStorage.setItem(key, allowed);
  const analytics = await boot();
  const delayed = analytics.captureAnalytics();
  await act(async () => {
    globalThis.localStorage.setItem(key, declined);
    globalThis.localStorage.setItem(key, allowed);
    notifyStorage(declined);
    delayed("job_applied", { surface: "mobile" });
    analytics.trackPageView("home");
    globalThis.localStorage.removeItem(key);
    notifyStorage(allowed);
    analytics.trackPageView("profile");
  });
  expect(button("Decline analytics")).toBeDefined();
  expect(sdk.logEvent).toHaveBeenCalledExactlyOnceWith("page_viewed", { surface: "mobile", route: "home" });
});

it("TC-DAT-005-A blocks an Expo Web grant when reading another tab's choice fails", async () => {
  device.platform.OS = "web";
  globalThis.localStorage.setItem(key, allowed);
  const analytics = await boot();
  vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => { throw new Error("Blocked"); });
  await act(async () => notifyStorage(allowed));
  expect(document.body.textContent).toContain("Couldn’t read");
  expect(button("Turn on analytics")).toBeDefined();
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
});

it("TC-DAT-005-A keeps a failed Expo Web withdrawal off until the member retries saving", async () => {
  device.platform.OS = "web";
  globalThis.localStorage.setItem(key, allowed);
  const analytics = await boot();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("Full"); });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("Blocked"); });
  await press("Turn off analytics");
  await act(async () => notifyStorage(allowed));
  expect(button("Retry saving")).toBeDefined();
  analytics.trackPageView("profile");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  await press("Retry saving");
  expect(JSON.parse(globalThis.localStorage.getItem(key)).analytics).toBe("denied");
  expect(button("Turn on analytics")).toBeDefined();
});

it("TC-DAT-005-A checks the latest Expo Web choice before publishing a local grant", async () => {
  device.platform.OS = "web";
  const analytics = await boot();
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(function (name, value) {
    write.call(this, name, value);
    write.call(this, key, declined);
    notifyStorage(declined);
  });
  await press("Turn on analytics");
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
  expect(button("Turn on analytics")).toBeDefined();
  await press("Turn on analytics");
  expect(button("Turn off analytics")).toBeDefined();
  expect(sdk.logEvent).toHaveBeenCalledOnce();
});

it("TC-DAT-005-A does not reopen Expo Web dispatch if a grant finishes after unmount", async () => {
  device.platform.OS = "web";
  const analytics = await boot();
  const { saveAnalyticsPreference } = await import("../src/analytics-preference");
  await act(async () => {
    const pending = saveAnalyticsPreference(true);
    root.unmount();
    root = undefined;
    await pending;
  });
  analytics.trackPageView("home");
  expect(sdk.logEvent).not.toHaveBeenCalled();
});

it("TC-ANA-001-A ignores unrelated stores and detaches the Expo Web listener on unmount", async () => {
  device.platform.OS = "web";
  globalThis.localStorage.setItem(key, allowed);
  const analytics = await boot();
  const delayed = analytics.captureAnalytics();
  await act(async () => {
    notifyStorage(null, "other");
    notifyStorage(null, key, globalThis.sessionStorage);
  });
  delayed("job_applied", { surface: "mobile" });
  expect(sdk.logEvent).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  root = undefined;
  sdk.resetAnalyticsData.mockClear();
  notifyStorage(allowed);
  analytics.trackPageView("home");
  expect(sdk.resetAnalyticsData).not.toHaveBeenCalled();
  expect(sdk.logEvent).toHaveBeenCalledOnce();
});
