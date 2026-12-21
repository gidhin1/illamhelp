import { expect, it, vi } from "vitest";
import { createSessionExpiry } from "../src/session-expiry";

it("TC-SES-007-A scopes a delayed denial to both the login and its current credential", () => {
  const sessions = createSessionExpiry();
  const expire = vi.fn();
  let token = "access";
  let login = "first";
  const unsubscribe = sessions.subscribe(() => token, expire, () => login);
  const stale = sessions.capture(token);
  login = "replacement";
  stale();
  const rotated = sessions.capture(token);
  token = "new";
  rotated();
  expect(expire).not.toHaveBeenCalled();
  sessions.capture(token)();
  expect(expire).toHaveBeenCalledExactlyOnceWith();
  unsubscribe();
});

it("keeps replacement subscriptions and ignores denials after unsubscribe", () => {
  const sessions = createSessionExpiry();
  const previous = vi.fn();
  const current = vi.fn();
  const unsubscribe = sessions.subscribe(() => "access", previous, () => "old");
  const stale = sessions.capture("access");
  const cleanup = sessions.subscribe(() => "access", current, () => "new");
  unsubscribe();
  stale();
  sessions.capture("access")();
  cleanup();
  sessions.capture("access")();
  expect(previous).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledExactlyOnceWith();
});
