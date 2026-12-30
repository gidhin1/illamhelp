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
let accessToken: string;
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({
    reviewAccess: access, loginId: "session", accessToken, hasAdminAccess: true, signOut: vi.fn(),
    user: { userId: "operator", publicUserId: "operator", roles: ["admin"] }
  })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), listModerationQueue: vi.fn()
}));

const moderator = {
  safety: false, safetyLead: false, badge: false, moderation: true, assignment: false, verification: false
};
const empty = { items: [], total: 0, nextCursor: null, limit: 1 };
const pending = {
  ...empty, total: 1, limit: 5,
  items: [{
    ownerUserId: "member", ownerDisplayName: "private-marker", mediaId: "upload-1",
    mediaState: "human_review_pending", kind: "image", purpose: "job", moderationJobId: "review",
    moderationCreatedAt: "2026-12-28T09:00:00Z", stage: "human_review", status: "pending",
    reasonCode: "private-marker", contentType: "image/jpeg", fileSizeBytes: 128
  } as const]
};
function queueLink() {
  const links = host.querySelectorAll('main a[href="/moderation"]');
  expect(links).toHaveLength(1);
  expect(links[0].textContent).toBe(staffDashboard.openQueue);
  return links[0];
}

function expectUnknown() {
  expect(host.querySelector('[data-testid="dashboard-pending-count"]')).toBeNull();
  expect(host.querySelector('[data-testid="dashboard-pending-list"]')).toBeNull();
  expect(host.textContent).not.toContain(staffDashboard.empty);
  expect(host.textContent).not.toContain(staffDashboard.pendingTitle);
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  access = moderator;
  accessToken = "token";
  vi.mocked(listModerationQueue).mockResolvedValue(empty);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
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
  await act(async () => root.render(<HomePage />));
  expect(listModerationQueue).toHaveBeenCalledTimes(4);
  expect(host.querySelector('[data-testid="dashboard-pending-count"]')?.textContent).toBe("0");
  expect(host.querySelector('a[href="/verifications"]')).toBeNull();
  expect(host.textContent).toContain(staffDashboard.empty);
  expect(host.querySelector('[data-testid="dashboard-pending-list"]')).toBeNull();
  queueLink();
});

it("TC-SCR-041-A keeps one queue action through loading, the eight-second timeout and retry", async () => {
  vi.useFakeTimers();
  access = { ...moderator, assignment: true, safety: true };
  const queue = vi.mocked(listModerationQueue);
  queue.mockImplementation((_, options) => new Promise((_, reject) => {
    options?.signal?.addEventListener("abort", () => reject(new Error("private-marker")));
  }));
  await act(async () => root.render(<HomePage />));
  const link = queueLink();
  await act(async () => { await vi.advanceTimersByTimeAsync(7999); });
  expect(host.querySelector('main [role="status"]')?.textContent).toBe(staffDashboard.loading);
  expect(host.querySelector("main button")).toBeNull();
  expectUnknown();

  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(queue.mock.calls.map(([, options]) => options?.signal?.aborted)).toEqual([true, true, true, true]);
  expect(queueLink()).toBe(link);
  expect(host.querySelector('main [role="alert"]')?.textContent).toBe(staffDashboard.timeout);
  expect(host.querySelector('main a[href="/verifications"]')?.textContent).toBe(staffVerification.assignTitle);
  expect(host.querySelector('main a[href="/safety"]')?.textContent).toBe(staffDashboard.safety);
  expect(host.querySelector('main a[href="/audit"]')?.textContent).toBe(staffDashboard.search);
  expectUnknown();

  queue.mockImplementation(async (_, options) => options?.status === "pending" || !options?.status ? pending : empty);
  const retry = host.querySelector<HTMLButtonElement>("main button")!;
  expect(retry.textContent).toBe(staffDashboard.retry);
  await act(async () => retry.click());
  expect(queue).toHaveBeenCalledTimes(8);
  expect(queue).toHaveBeenCalledWith("token", expect.objectContaining({ status: "pending", newestFirst: false, limit: 5 }));
  expect(queueLink()).toBe(link);
  expect(host.querySelector('main [role="alert"]')).toBeNull();
  expect(host.querySelector('[data-testid="dashboard-pending-count"]')?.textContent).toBe("1");
  expect(host.querySelectorAll("main bdi")).toHaveLength(1);
  expect(host.querySelector("main bdi")?.textContent).toBe("upload-1");
  expect(host.textContent).toContain(staffDashboard.human);
  expect(host.textContent).not.toContain("private-marker");
});

it.each(["populated", "empty", "failed"])("TC-SCR-041-A hides the %s result while renewed access loads", async state => {
  const queue = vi.mocked(listModerationQueue);
  if (state === "populated") queue.mockResolvedValueOnce(pending);
  if (state === "failed") queue.mockRejectedValueOnce(new Error("private-marker"));
  await act(async () => root.render(<HomePage />));
  const link = queueLink();
  expect(host.textContent).toContain(
    state === "failed" ? staffDashboard.retry : state === "empty" ? staffDashboard.empty : "upload-1"
  );

  let finish!: (value: typeof pending) => void;
  queue.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  accessToken = "renewed";
  await act(async () => root.render(<HomePage />));
  expect(queueLink()).toBe(link);
  expect(queue.mock.calls.slice(4).map(([token]) => token)).toEqual(Array(4).fill("renewed"));
  expect(host.querySelector('main [role="status"]')?.textContent).toBe(staffDashboard.loading);
  expect(host.querySelector('main [role="alert"]')).toBeNull();
  expectUnknown();

  await act(async () => finish(pending));
  expect(host.querySelector("main bdi")?.textContent).toBe("upload-1");
  expect(queueLink()).toBe(link);
});

it("TC-SCR-041-A withholds the preview and all counts on a partial failure", async () => {
  const queue = vi.mocked(listModerationQueue);
  queue.mockResolvedValueOnce(pending).mockRejectedValueOnce(new Error("private-marker"));
  await act(async () => root.render(<HomePage />));
  expect(queue.mock.calls.every(([, options]) => options?.signal?.aborted)).toBe(true);
  expect(host.textContent).not.toContain("private-marker");
  expect(host.querySelector('main [role="alert"]')?.textContent).toBe(staffDashboard.loadError);
  expectUnknown();
  queueLink();
});

it.each([
  { ...empty, total: 1 },
  { ...pending, total: 0 }
])("TC-SCR-041-A never reports an empty queue when the preview contradicts a total of $total", async page => {
  vi.mocked(listModerationQueue).mockResolvedValueOnce(page);
  await act(async () => root.render(<HomePage />));
  expect(host.querySelector('main [role="alert"]')?.textContent).toBe(staffDashboard.loadError);
  expectUnknown();
  queueLink();
});

it("TC-ADM-003-A aborts outstanding reads and ignores late rows when moderation access ends", async () => {
  let finish!: (value: typeof pending) => void;
  const queue = vi.mocked(listModerationQueue);
  queue.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<HomePage />));
  queueLink();
  access = { ...moderator, moderation: false, verification: true };
  await act(async () => root.render(<HomePage />));
  expect(queue.mock.calls.map(([, options]) => options?.signal?.aborted)).toEqual([true, true, true, true]);
  await act(async () => finish(pending));
  expect(host.querySelector('a[href="/moderation"]')).toBeNull();
  expect(host.querySelector('main a[href="/verifications"]')?.textContent).toBe(staffDashboard.reviewVerification);
  expect(host.textContent).not.toContain("upload-1");
  expectUnknown();
});
