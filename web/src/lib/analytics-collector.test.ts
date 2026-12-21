// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { analyticsDestination, collect, resetCollector } from "./analytics-collector";
import { ANALYTICS_CONSENT_STORAGE_KEY, captureAnalytics, resetAnalytics, setAnalyticsConsent } from "./analytics";
import { clearAccessToken, SESSION_CHANGE, writeAccessToken } from "../components/session/session-storage";
import { WEB_SESSION_MARKER } from "./member-session";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "G-PLAYWRIGHT");
  vi.stubEnv("NEXT_PUBLIC_GTM_ID", "");
  vi.stubGlobal("MessageChannel", class {
    port1 = { postMessage: vi.fn(), close: vi.fn() };
    port2 = { close: vi.fn() };
  });
});

afterEach(() => {
  resetAnalytics();
  localStorage.clear();
  clearAccessToken();
  document.cookie = WEB_SESSION_MARKER + "=; Max-Age=0; Path=/";
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ["", ""], ["GTM-TEST", ""], ["G-PLAYWRIGHT", "GTM-TEST"],
  ["G-PLAYWRIGHT?other", ""], ["", "GTM-"], ["", "GTM-TEST/other"], [" ", "GTM-TEST"]
])("TC-ANA-002-A does not create a frame for invalid or competing destinations (%s, %s)", (measurement, container) => {
  vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", measurement);
  vi.stubEnv("NEXT_PUBLIC_GTM_ID", container);
  expect(analyticsDestination()).toBeUndefined();
  setAnalyticsConsent({ analytics: "granted", ads: "denied" });
  expect(document.querySelector("iframe")).toBeNull();
});

it("TC-ANA-002-A selects only the configured container", () => {
  vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "");
  vi.stubEnv("NEXT_PUBLIC_GTM_ID", "GTM-ABC123");
  setAnalyticsConsent({ analytics: "granted", ads: "denied" });
  const send = connect(document.querySelector("iframe")!.contentWindow!);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toMatchObject({ measurement: "", container: "GTM-ABC123" });
});

it.each(["withdrawal", "damaged receipt", "login", "hosted login", "destination"])(
  "TC-DAT-005-A cancels a pending collector handshake after %s before a storage event", changed => {
    setAnalyticsConsent({ analytics: "granted", ads: "denied" });
    const frame = document.querySelector("iframe")!;
    if (changed === "withdrawal") localStorage.removeItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (changed === "damaged receipt") localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, '{"analytics":"granted"}');
    if (changed === "login") localStorage.setItem(SESSION_CHANGE, "next");
    if (changed === "hosted login") document.cookie = WEB_SESSION_MARKER + "=" + "a".repeat(43) + "; Path=/";
    if (changed === "destination") vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "G-1234567890");
    expect(connect(frame.contentWindow!)).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  }
);

function connect(source: Window, origin = "null") {
  const port = { postMessage: vi.fn(), close: vi.fn() };
  window.dispatchEvent(new MessageEvent("message", {
    source, origin, data: "illamhelp:measurement-ready", ports: [port as unknown as MessagePort]
  }));
  return port.postMessage;
}

const first = { iss: "private_issuer", sub: "private_member", sid: "private_session" };
function directToken(hints: Partial<typeof first>, sequence = 1) {
  return `header.${btoa(JSON.stringify({ ...hints, sequence })).replace(/=+$/, "")}.signature`;
}

it.each([
  ["new account", directToken({ ...first, sub: "other" })],
  ["new session", directToken({ ...first, sid: "second" })],
  ["new issuer", directToken({ ...first, iss: "other" })],
  ["incomplete login", directToken({ sub: first.sub })],
  ["logout", null]
] as const)("TC-ANA-005-A drops queued and delayed events on a direct %s before the tab signal", (_, replacement) => {
  writeAccessToken(directToken(first));
  setAnalyticsConsent({ analytics: "granted", ads: "denied" });
  const late = captureAnalytics();
  const frame = document.querySelector("iframe")!;
  if (replacement) writeAccessToken(replacement);
  else clearAccessToken();
  expect(connect(frame.contentWindow!)).not.toHaveBeenCalled();
  late("faq_viewed", { surface: "web" });
  expect(document.querySelector("iframe")).toBeNull();
});

it("TC-ANA-005-A allows same-login rotation without handing identity or tokens to the collector", () => {
  writeAccessToken(directToken(first));
  setAnalyticsConsent({ analytics: "granted", ads: "denied" });
  const frame = document.querySelector("iframe")!;
  writeAccessToken(directToken(first, 2));
  const send = connect(frame.contentWindow!);
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/private_|header\.|signature/);
});

it("TC-ANA-005-A never opens a collector on an unreadable direct login", () => {
  writeAccessToken("unreadable");
  setAnalyticsConsent({ analytics: "granted", ads: "denied" });
  expect(document.querySelector("iframe")).toBeNull();
});

it("transfers the event stream only once to the current isolated frame", () => {
  collect("landing_viewed", { surface: "web", route: "/" }, () => true);
  const frame = document.querySelector("iframe")!;
  expect(frame.name).toBe(location.origin);
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(connect(window)).not.toHaveBeenCalled();
  expect(connect(frame.contentWindow!, location.origin)).not.toHaveBeenCalled();
  expect(connect(frame.contentWindow!)).toHaveBeenCalledTimes(1);
  expect(connect(frame.contentWindow!)).not.toHaveBeenCalled();
});

it("ignores a retired sender and drops the queued stream if the new frame never connects", () => {
  collect("landing_viewed", { surface: "web", route: "/" }, () => true);
  const before = document.querySelector("iframe")!.contentWindow!;
  resetCollector();
  collect("page_viewed", { surface: "web", route: "/faq" }, () => true);
  expect(connect(before)).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(document.querySelector("iframe")).toBeNull();
});
