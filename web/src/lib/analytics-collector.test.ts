// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collect, resetCollector } from "./analytics-collector";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID", "G-PLAYWRIGHT");
  vi.stubGlobal("MessageChannel", class {
    port1 = { postMessage: vi.fn(), close: vi.fn() };
    port2 = { close: vi.fn() };
  });
});

afterEach(() => {
  resetCollector();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function connect(source: Window, origin = "null") {
  const port = { postMessage: vi.fn(), close: vi.fn() };
  window.dispatchEvent(new MessageEvent("message", {
    source, origin, data: "illamhelp:measurement-ready", ports: [port as unknown as MessagePort]
  }));
  return port.postMessage;
}

it("transfers the event stream only once to the current isolated frame", () => {
  collect("landing_viewed", { surface: "web", route: "/" });
  const frame = document.querySelector("iframe")!;
  expect(frame.name).toBe(location.origin);
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(connect(window)).not.toHaveBeenCalled();
  expect(connect(frame.contentWindow!, location.origin)).not.toHaveBeenCalled();
  expect(connect(frame.contentWindow!)).toHaveBeenCalledTimes(1);
  expect(connect(frame.contentWindow!)).not.toHaveBeenCalled();
});

it("ignores a retired sender and drops the queued stream if the new frame never connects", () => {
  collect("landing_viewed", { surface: "web", route: "/" });
  const before = document.querySelector("iframe")!.contentWindow!;
  resetCollector();
  collect("page_viewed", { surface: "web", route: "/faq" });
  expect(connect(before)).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(document.querySelector("iframe")).toBeNull();
});
