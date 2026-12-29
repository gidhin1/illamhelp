// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffVerification } from "@illamhelp/shared-types/messages/staffVerification";
import { staffDashboard } from "@illamhelp/shared-types/messages/staffDashboard";
import { listModerationQueue, type ReviewAccess } from "@/lib/api";
import HomePage from "./page";
import ModerationPage from "./moderation/page";

let access: ReviewAccess;
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({
    reviewAccess: access, loginId: "session", accessToken: "token", hasAdminAccess: true, signOut: vi.fn(),
    user: { userId: "operator", publicUserId: "operator", roles: ["admin"] }
  })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), listModerationQueue: vi.fn()
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(listModerationQueue).mockResolvedValue({ items: [], total: 0, nextCursor: null, limit: 1 });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { safety: false, safetyLead: false, badge: false, moderation: false, assignment: true, verification: false },
  { safety: false, safetyLead: false, badge: false, moderation: false, assignment: false, verification: true },
  { safety: true, safetyLead: false, badge: false, moderation: false, assignment: false, verification: false },
  { safety: false, safetyLead: true, badge: false, moderation: false, assignment: false, verification: false },
  { safety: false, safetyLead: false, badge: false, moderation: false, assignment: false, verification: false }
])("TC-ADM-003-A never loads uploads from the dashboard or a direct queue URL for %j", async duties => {
  access = duties;
  await act(async () => root.render(<HomePage />));
  const link = host.querySelector('main a[href="/verifications"]');
  expect(link?.textContent).toBe(duties.assignment ? staffVerification.assignTitle :
    duties.verification ? staffDashboard.reviewVerification : undefined);
  expect(host.querySelector('a[href="/moderation"]')).toBeNull();
  expect(host.querySelector('main a[href="/safety"]')?.textContent).toBe(
    duties.safety || duties.safetyLead ? staffDashboard.safety : undefined);
  expect(host.querySelector('[data-testid="dashboard-pending-count"]')).toBeNull();
  expect(listModerationQueue).not.toHaveBeenCalled();
  await act(async () => root.render(<ModerationPage />));
  expect(host.querySelector("main h1")?.textContent).toBe(staffTools.staffAccess);
  expect(listModerationQueue).not.toHaveBeenCalled();
});

it("TC-ADM-003-A shows upload counts without a verification shortcut for a moderator", async () => {
  access = { safety: false, safetyLead: false, badge: false, moderation: true, assignment: false, verification: false };
  await act(async () => root.render(<HomePage />));
  expect(listModerationQueue).toHaveBeenCalledTimes(4);
  expect(host.querySelector('[data-testid="dashboard-pending-count"]')?.textContent).toBe("0");
  expect(host.querySelector('a[href="/verifications"]')).toBeNull();
});
