// @vitest-environment jsdom
import React, { act, createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { navigation } from "@illamhelp/shared-types/messages/navigation";
import { alertBadge } from "@illamhelp/shared-types/messages/alertBadge";
import { MobileShell } from "../src/navigation/MobileShell";
import { AppThemeProvider, useAppTheme, useThemePreference } from "../src/theme-context";

// Substitute the catalog before the registry builds its route metadata so that
// copied English labels fail for both route items and shell controls.
vi.mock("@illamhelp/shared-types/messages/navigation", async importOriginal => {
  const { navigation: english } = await importOriginal();
  return { navigation: Object.fromEntries(Object.keys(english).map(key => [key, "⟦" + key + " extended⟧"])) };
});

// Expose taps and gestures without waiting for an animation clock.
const native = vi.hoisted(() => ({
  wrap: ({ children }) => children,
  manager: { isRTL: false }, dismiss: vi.fn(), write: vi.fn(), signOut: vi.fn()
}));
vi.mock("react-native", () => ({
  I18nManager: native.manager, Keyboard: { dismiss: native.dismiss },
  useColorScheme: () => "light", useWindowDimensions: () => ({ fontScale: 1.6 }),
  StyleSheet: { create: styles => styles }, View: native.wrap, ScrollView: native.wrap,
  Text: ({ children }) => h("span", null, children),
  Pressable: ({ testID, children, onPress, accessibilityLabel, accessibilityHint, accessibilityState }) =>
    h("button", {
      id: testID, onClick: onPress, "aria-label": accessibilityLabel, "aria-description": accessibilityHint,
      "aria-expanded": accessibilityState?.expanded, "aria-pressed": accessibilityState?.selected
    }, children)
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: native.wrap }, useSharedValue: value => React.useRef({ value }).current,
  useAnimatedStyle: () => ({}), Easing: { out: vi.fn() }, runOnJS: callback => callback,
  withTiming: (value, _, done) => { done?.(true); return value; }
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: native.wrap,
  Gesture: { Pan: () => ({
    activeOffsetX() { return this; },
    onUpdate(handler) { native.drag = handler; return this; },
    onEnd(handler) { native.release = handler; return this; }
  }) }
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("react-native-paper", () => ({ PaperProvider: native.wrap }));
vi.mock("@expo/vector-icons/MaterialCommunityIcons", () => ({ default: () => null }));
vi.mock("../src/paper-theme", () => ({ buildPaperTheme: () => ({}) }));
vi.mock("../src/components", () => ({ useReduceMotion: () => true }));
vi.mock("../src/navigation/icons", () => ({ NavIcon: () => null }));
vi.mock("../src/device-preferences", () => ({
  readDevicePreference: async () => null, writeDevicePreference: native.write
}));

const { document } = globalThis;
const button = id => document.getElementById(id);
const press = id => act(async () => button(id).click());
const label = id => button(id).getAttribute("aria-label");
const selected = id => button(id).getAttribute("aria-pressed") === "true";
let root;

function Navigation({ count }) {
  const [drawerOpen, open] = useState(false);
  const [jobsExpanded, expand] = useState(false);
  const [currentRoute, navigate] = useState("home");
  const { preference, setPreference } = useThemePreference();
  const { mode } = useAppTheme();
  return h(MobileShell, {
    currentRoute, drawerOpen, jobsExpanded, unreadAlertsCount: count, user: { publicUserId: "fixture" },
    onToggleDrawer: () => open(value => !value), onToggleJobsExpanded: () => expand(value => !value),
    onNavigate: navigate, onSignOut: native.signOut, themePreference: preference, setThemePreference: setPreference
  }, h("output", null, currentRoute + "/" + mode));
}
const show = count => act(async () => root.render(h(AppThemeProvider, null, h(Navigation, { count }))));
const status = () => document.querySelector("output").textContent;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  native.write.mockResolvedValue(undefined);
  root = createRoot(document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  native.manager.isRTL = false;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("TC-LNG-004-A uses separate visible and spoken messages while saving raw preferences", async () => {
  await show();
  expect(label("app-drawer-toggle")).toBe(navigation.openMenu);
  expect(label("app-header-profile")).toBe(navigation.openProfile);
  await press("app-drawer-toggle");
  expect(native.dismiss).toHaveBeenCalledOnce();
  expect(label("app-drawer-scrim")).toBe(navigation.closeMenu);
  expect(label("drawer-nav-jobs-toggle")).toBe(navigation.jobs);
  expect(button("drawer-nav-jobs-toggle").textContent).toBe(navigation.jobs);
  expect(document.body.textContent).toContain(navigation.appearance);
  expect(document.body.textContent).toContain(navigation.explore);
  expect(selected("theme-system")).toBe(true);
  for (const preference of ["dark", "light", "system"]) {
    const id = "theme-" + preference;
    expect(button(id).textContent).toBe(navigation[preference]);
    expect(label(id)).toBe(navigation[preference + "Theme"]);
    await press(id);
    expect(status()).toBe("home/" + (preference === "dark" ? "dark" : "light"));
    expect(native.write).toHaveBeenLastCalledWith("illamhelp.theme.preference", preference);
    expect(["theme-system", "theme-dark", "theme-light"].filter(selected)).toEqual([id]);
  }
  expect(button("drawer-signout").textContent).toBe(navigation.signOut);
  expect(label("drawer-signout")).toBe(navigation.signOut);
  await press("drawer-signout");
  expect(native.signOut).toHaveBeenCalledOnce();
  await press("app-drawer-scrim");
  expect(button("drawer-signout")).toBeNull();
});

it("TC-LNG-004-A keeps routes, group selection, alert hints and titles consistent after navigation", async () => {
  await show(null);
  for (const [id, route, title] of [
    ["app-header-profile", "profile", navigation.profile],
    ["tab-home", "home", navigation.home],
    ["tab-privacy", "privacy", navigation.privacy],
    ["tab-jobs-discover", "jobs-discover", navigation.jobs]
  ]) {
    await press(id);
    expect(status()).toBe(route + "/light");
    expect(selected("tab-" + route)).toBe(true);
    expect(label("tab-" + route)).toBe(title);
    expect(button("tab-" + route).textContent).toBe(title);
    expect(document.querySelector("span").textContent).toBe(title);
  }
  await press("app-drawer-toggle");
  expect(button("drawer-nav-alerts").getAttribute("aria-description")).toBe(alertBadge.unavailable);
  await show(110);
  expect(button("drawer-nav-alerts").getAttribute("aria-description")).toBe(alertBadge.description({ count: 110 }));
  expect(button("drawer-nav-alerts").textContent).toContain("99+");
  expect(button("drawer-nav-jobs-posted")).toBeNull();
  await press("drawer-nav-jobs-toggle");
  expect(button("drawer-nav-jobs-toggle").getAttribute("aria-expanded")).toBe("true");
  for (const [route, caption, title] of [
    ["jobs-posted", navigation.postedByMe, navigation.myJobs],
    ["jobs-assigned", navigation.assignedToMe, navigation.assignedJobs],
    ["jobs-applications", navigation.myApplications, navigation.myApplications],
    ["jobs-discover", navigation.discover, navigation.jobs],
    ["people", navigation.people, navigation.people],
    ["verify", navigation.verify, navigation.verify],
    ["alerts", navigation.alerts, navigation.alerts],
    ["settings", navigation.settings, navigation.settings],
    ["help", navigation.help, navigation.help]
  ]) {
    const id = "drawer-nav-" + route;
    expect(label(id)).toBe(caption);
    expect(button(id).textContent).toContain(caption);
    await press(id);
    expect(status()).toBe(route + "/light");
    expect(button("app-drawer-scrim")).toBeNull();
    expect(selected("tab-jobs-discover")).toBe(route.startsWith("jobs-"));
    expect(document.querySelector("span").textContent).toBe(title);
    await press("app-drawer-toggle");
    expect(selected(id)).toBe(true);
  }
});

it.each([false, true])("TC-LNG-004-C dismisses toward the drawer edge with RTL set to %s", async rtl => {
  native.manager.isRTL = rtl;
  await show();
  await press("app-drawer-toggle");
  const drag = translationX => act(async () => {
    native.drag({ translationX });
    native.release({ translationX, velocityX: 0 });
  });
  await drag(rtl ? -100 : 100);
  expect(button("app-drawer-scrim")).not.toBeNull();
  await drag(rtl ? 100 : -100);
  expect(button("app-drawer-scrim")).toBeNull();
});
