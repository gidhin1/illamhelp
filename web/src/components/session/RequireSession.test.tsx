// @vitest-environment jsdom
import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery } from "@illamhelp/shared-types/messages/identityRecovery";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { captureMemberExpiry } from "@/lib/session-expiry";
import { RequireSession } from "./RequireSession";
import { SessionProvider } from "./SessionProvider";
import { clearAccessToken, clearRefreshToken, readRefreshToken, writeAccessToken, writeRefreshToken } from "./session-storage";

vi.mock("next/navigation", () => ({ usePathname: () => "/profile" }));
vi.mock("@/lib/analytics", () => ({ resetAnalytics: vi.fn() }));
const copy = { ...identity };
const view = <RequireSession><p>Member profile</p></RequireSession>;
const member = () => Response.json({ userId: "member", publicUserId: "worker", tokenSubject: "member", userType: "both", roles: [] });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.assign(identity, copy);
  clearAccessToken();
  clearRefreshToken();
  localStorage.clear();
});

it("TC-LNG-004-E guards both member access links if the wording changes after display", () => {
  render(view, { wrapper: SessionProvider });
  expect(screen.getByRole("heading", { name: copy.requiredTitle })).toBeDefined();
  expect(screen.getByText(copy.requiredDetails)).toBeDefined();
  expect(screen.getByRole("link", { name: copy.create }).getAttribute("href")).toBe("/auth/register");
  const link = screen.getByRole("link", { name: copy.signIn });
  expect(link.getAttribute("href")).toBe("/auth/login");
  Reflect.deleteProperty(identity, "requiredTitle");
  expect(fireEvent.click(link)).toBe(false);
  expect(screen.getByRole("alert").textContent).toBe(identityRecovery.webDetails);
  expect(screen.queryByRole("link")).toBeNull();
});

it("TC-LNG-004-E preserves a verified member's activity during an identity resource failure", async () => {
  writeAccessToken("active");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(member()));
  Reflect.deleteProperty(identity, "checking");
  render(view, { wrapper: SessionProvider });
  await screen.findByText("Member profile");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  [401, "DENIED", copy.expired],
  [403, "EMAIL_VERIFICATION_REQUIRED", copy.verifyEmail],
  [503, "REFRESH_UNCONFIRMED", copy.unconfirmed],
  [503, "SERVICE_BUSY", copy.renewalError]
] as const)("TC-LNG-004-A identifies a %i %s renewal failure and hides the prior view", async (status, code, expected) => {
  writeAccessToken("active");
  writeRefreshToken("grant");
  const fetcher = vi.fn().mockResolvedValueOnce(member())
    .mockResolvedValueOnce(Response.json({ code, message: "private-marker" }, { status }));
  vi.stubGlobal("fetch", fetcher);
  render(view, { wrapper: SessionProvider });
  expect(screen.getByRole("heading", { name: copy.checking })).toBeDefined();
  await screen.findByText("Member profile");
  await act(async () => captureMemberExpiry("active")());
  expect((await screen.findByRole("alert")).textContent).toBe(expected);
  expect(screen.queryByText("Member profile")).toBeNull();
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(readRefreshToken()).toBe(code === "SERVICE_BUSY" ? "grant" : null);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
