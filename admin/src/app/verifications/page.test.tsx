// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffToolsRecovery } from "@illamhelp/shared-types/messages/staffToolsRecovery";
import { staffVerification as copy } from "@illamhelp/shared-types/messages/staffVerification";
import {
  getModerationDetails, listVerifications, reviewVerification,
  type ModerationDetails, type VerificationRecord,
} from "@/lib/api";
import VerificationsPage from "./page";

vi.mock("next/navigation", () => ({ usePathname: () => "/verifications" }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({
    loginId: "session", accessToken: "test-token", hasAdminAccess: true, signOut: vi.fn(),
    user: { userId: "operator", publicUserId: "staff", roles: ["admin"] },
  }),
}));
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  getModerationDetails: vi.fn(), listVerifications: vi.fn(), reviewVerification: vi.fn(),
}));

const timestamp = "2026-01-01T12:00:00Z";
const request: VerificationRecord = {
  id: "req", userId: "member-id", documentType: "government_id", documentMediaIds: ["doc"],
  notes: "درخواست", status: "pending", reviewerUserId: null, reviewerNotes: null, reviewedAt: null,
  createdAt: timestamp, updatedAt: timestamp,
};
const preview: ModerationDetails = {
  media: {
    id: "doc", ownerUserId: request.userId, profileUserId: null, jobId: null, kind: "image",
    purpose: "verification_document", state: "approved", bucketName: "private", objectKey: "example",
    contentType: "image/png", fileSizeBytes: 250, checksumSha256: "a".repeat(64),
    createdAt: timestamp, updatedAt: timestamp, moderationReasonCodes: [], aiScores: null,
    previewUrl: "https://storage.invalid/example", previewUrlExpiresAt: "2099-01-01T00:00:00Z",
  },
  moderationJobs: [],
};

const original = { ...copy };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(copy, original);
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(items: VerificationRecord[] = [request]) {
  vi.mocked(listVerifications).mockResolvedValue({ items, limit: 100, nextCursor: null, total: items.length });
  await act(async () => root.render(<VerificationsPage />));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}

function button(text: string) {
  const match = [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === text);
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

async function openRequest() {
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
}

it("TC-LNG-004-B renders queue and document counts and preserves the status filter ID", async () => {
  await render([request, { ...request, id: "next", documentType: "private-marker", documentMediaIds: [], status: "under_review" }]);
  expect(host.textContent).toContain("Showing 2 of 2 requests");
  expect(host.textContent).toContain(copy.searchHint);
  const list = host.querySelector(".verification-queue-list")!;
  expect(list.textContent).toContain("1 private document ·");
  expect(list.textContent).toContain("0 private documents ·");
  expect(list.textContent).toContain(copy.governmentId);
  expect(list.textContent).toContain(copy.otherDocument);
  expect(list.textContent).toContain(copy.underReview);
  expect(list.textContent).not.toMatch(/private-marker|government_id|under_review/);
  expect(list.querySelector('bdi[dir="ltr"]')?.textContent).toBe(request.userId);
  await act(async () => button(copy.underReview).click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(listVerifications).toHaveBeenLastCalledWith(expect.objectContaining({ status: "under_review" }), "test-token");
});

it("TC-LNG-004-A uses safe feedback for failed previews and mismatched private evidence", async () => {
  vi.mocked(getModerationDetails).mockRejectedValueOnce(new Error("private-marker"))
    .mockResolvedValueOnce({ ...preview, media: { ...preview.media, ownerUserId: "other" } });
  await openRequest();
  expect(host.textContent).toContain("Showing 1 of 1 request");
  expect(host.querySelector(".verification-review-panel bdi:not([dir])")?.textContent).toBe(request.notes);
  await act(async () => button(copy.previewOpen).click());
  expect(getModerationDetails).toHaveBeenCalledWith("doc", "test-token", request.id);
  expect(host.textContent).toContain(copy.previewError);
  expect(host.textContent).not.toContain("private-marker");
  await act(async () => button(copy.previewOpen).click());
  expect(host.textContent).toContain(copy.changed);
  expect(host.querySelector(".verification-review-panel img")).toBeNull();
  expect(button(copy.approve).disabled).toBe(true);
});

async function openConfirmation() {
  vi.mocked(getModerationDetails).mockResolvedValue(preview);
  await openRequest();
  await act(async () => button(copy.previewOpen).click());
  const image = host.querySelector(".verification-review-panel img")!;
  expect(image.getAttribute("alt")).toBe(copy.previewDescription);
  expect(button(copy.approve).disabled).toBe(true);
  await act(async () => { image.dispatchEvent(new Event("load")); });
  await act(async () => button(copy.approve).click());
  expect(document.body.textContent).toContain(copy.approveEffect);
  return image;
}

it("TC-LNG-004-A sends the decision ID and displays the complete receipt without keeping the preview", async () => {
  vi.mocked(reviewVerification).mockResolvedValue({
    ...request, status: "approved", reviewedAt: timestamp, reviewerUserId: "operator",
  });
  const image = await openConfirmation();
  await act(async () => button(staffTools.approve).click());
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, { decision: "approved", notes: undefined }, "test-token");
  expect(host.textContent).toContain(copy.approvedReceipt);
  expect(image.isConnected).toBe(false);
});

it("TC-LNG-004-C closes a private preview and blocks approval when confirmation wording changes", async () => {
  const image = await openConfirmation();
  Object.assign(copy, { approveEffect: "Untrusted confirmation" });
  await act(async () => button(staffTools.approve).click());
  expect(reviewVerification).not.toHaveBeenCalled();
  expect(host.textContent).toContain(staffToolsRecovery.title);
  expect(document.body.textContent).not.toContain(request.notes);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(image.isConnected).toBe(false);
});
