// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { staff } from "@illamhelp/shared-types/messages/staff";
import { staffNavigation } from "@illamhelp/shared-types/messages/staffNavigation";
import { staffRecovery } from "@illamhelp/shared-types/messages/staffRecovery";

import { PageShell } from "./PageShell";
import type { ReviewAccess } from "@/lib/api";

const signOut = vi.fn();
const operator = { publicUserId: "staff-123", roles: ["support"] };
let user: typeof operator | null;
let hasAdminAccess: boolean;
let reviewAccess: ReviewAccess;
let pathname: string;
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("./session/SessionProvider", () => ({ useSession: () => ({ user, hasAdminAccess, reviewAccess, signOut }) }));

const original = { ...staffNavigation };
const signOutText = staff.signOut;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  pathname = "/audit";
  user = operator;
  hasAdminAccess = true;
  reviewAccess = { safety: false, safetyLead: false, badge: false, moderation: true, verification: true, assignment: false };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(staffNavigation, original);
  Object.assign(staff, { signOut: signOutText });
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<PageShell>Queue</PageShell>));
}

it("TC-LNG-004-C binds both staff menus, roles and skip link to the catalogue without changing routes", async () => {
  for (const key of Object.keys(original)) Object.assign(staffNavigation, { [key]: `⟦${key}⟧` });
  reviewAccess.safety = true;
  pathname = "/verifications/request";
  await render();

  const skip = host.querySelector<HTMLAnchorElement>(".skip-link")!;
  expect(skip.textContent).toBe(staffNavigation.skipToContent);
  expect(host.querySelector(skip.hash)?.textContent).toBe("Queue");
  const [sidebar, mobile] = host.querySelectorAll("nav");
  for (const nav of [sidebar, mobile]) {
    expect(nav.getAttribute("aria-label")).toBe(staffNavigation.navigation);
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(nav.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe("/verifications");
  }
  const brand = sidebar.querySelector("a")!;
  expect(brand.title).toBe(staffNavigation.dashboard);
  expect(brand.getAttribute("aria-label")).toBe(staffNavigation.dashboard);
  expect(brand.textContent).toContain(staffNavigation.brand);
  for (const [href, full, short = full] of [
    ["/", staffNavigation.dashboard],
    ["/moderation", staffNavigation.moderation],
    ["/verifications", staffNavigation.verifications, staffNavigation.verificationShort],
    ["/safety", staffNavigation.safety, staffNavigation.safetyShort],
    ["/audit", staffNavigation.audit, staffNavigation.auditShort]
  ]) {
    const desktopLink = sidebar.querySelector<HTMLAnchorElement>(`.nav-item-hover[href="${href}"]`)!;
    expect(desktopLink.title).toBe(full);
    expect(desktopLink.textContent).toBe(full);
    expect(desktopLink.getAttribute("aria-label")).toBe(full);
    const mobileLink = mobile.querySelector(`a[href="${href}"]`)!;
    expect(mobileLink.textContent).toBe(short);
    expect(mobileLink.getAttribute("aria-label")).toBe(full);
  }
  expect(sidebar.querySelector("bdi")?.textContent).toBe(operator.publicUserId);
  expect(sidebar.querySelector(".pill")?.textContent).toBe(staffNavigation.support);
  for (const [path, label] of [
    ["/privacy-policy", staffNavigation.privacy], ["/terms", staffNavigation.terms],
    ["/faq", staffNavigation.faq], ["/help", staffNavigation.help]
  ]) {
    expect(sidebar.querySelector(`a[href$="${path}"]`)?.textContent).toBe(label);
  }
  user = { ...operator, roles: ["admin"] };
  await render();
  expect(sidebar.querySelector(".pill")?.textContent).toBe(staffNavigation.admin);
});

it("TC-LNG-004-C keeps working sign out controls when staff sign-in text is malformed", async () => {
  Object.assign(staff, { signOut: "invalid" });
  await render();

  const buttons = host.querySelectorAll<HTMLButtonElement>("nav button");
  expect(buttons).toHaveLength(2);
  expect(buttons[0].getAttribute("aria-label")).toBe(staffRecovery.signOut);
  for (const button of buttons) {
    expect(button.type).toBe("button");
    expect(button.textContent).toBe(staffRecovery.signOut);
    await act(async () => button.click());
  }
  expect(signOut).toHaveBeenCalledTimes(2);
});

it.each([
  ["/auth/login", operator, true],
  ["/", null, true],
  ["/audit", operator, false]
] as const)("TC-LNG-004-C withholds both menus for disallowed staff access on %s", async (path, account, allowed) => {
  pathname = path;
  user = account;
  hasAdminAccess = allowed;
  await render();
  expect(host.querySelector("nav")).toBeNull();
  expect(host.textContent).not.toContain(operator.publicUserId);
});

it.each([
  { safety: false, safetyLead: false, badge: false, moderation: true, verification: false, assignment: false },
  { safety: false, safetyLead: false, badge: false, moderation: false, verification: true, assignment: false },
  { safety: false, safetyLead: false, badge: false, moderation: false, verification: false, assignment: true },
  { safety: false, safetyLead: true, badge: false, moderation: false, verification: false, assignment: false },
  { safety: true, safetyLead: false, badge: false, moderation: false, verification: false, assignment: false },
  { safety: false, safetyLead: false, badge: false, moderation: false, verification: false, assignment: false }
])("TC-ADM-003-A limits both menus to fresh duties %j", async access => {
  reviewAccess = access;
  await render();
  for (const menu of host.querySelectorAll("nav")) {
    expect(Boolean(menu.querySelector('a[href="/moderation"]'))).toBe(access.moderation);
    expect(Boolean(menu.querySelector('a[href="/verifications"]'))).toBe(access.verification || access.assignment);
    expect(Boolean(menu.querySelector('a[href="/safety"]'))).toBe(access.safety || access.safetyLead);
    expect(menu.querySelector('a[href="/audit"]')).not.toBeNull();
  }
});
