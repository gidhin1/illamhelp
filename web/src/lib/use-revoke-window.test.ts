// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useRevokeWindow } from "./use-revoke-window";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const job = {
  acceptedApplicationId: "original",
  serverNow: "2026-06-04T08:00:00Z",
  assignmentRevokeUntil: "2026-06-04T08:00:02Z"
};

it("uses the server deadline, subtracts time in transit and expires with a slow client clock", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-04T07:50:00Z"));
  const { result } = renderHook(useRevokeWindow);
  const start = performance.now();
  vi.advanceTimersByTime(1_500);
  act(() => result.current.sync(job, start));
  expect(result.current.remainingMs).toBe(500);
  act(() => vi.advanceTimersByTime(500));
  expect(result.current.remainingMs).toBe(0);
  act(() => result.current.sync(job, start));
  expect(result.current.remainingMs).toBe(0);
});

it("replaces the timer on resume and hides revoke when the server no longer reports an assignment", () => {
  vi.useFakeTimers();
  const { result } = renderHook(useRevokeWindow);
  act(() => result.current.sync(job, performance.now()));
  act(() => vi.advanceTimersByTime(1_500));
  act(() => result.current.sync({ ...job, acceptedApplicationId: "replacement" }, performance.now()));
  act(() => vi.advanceTimersByTime(500));
  expect(result.current.remainingMs).toBeGreaterThan(0);
  act(() => result.current.sync({ ...job, acceptedApplicationId: null }, performance.now()));
  expect(result.current.remainingMs).toBe(0);
});
