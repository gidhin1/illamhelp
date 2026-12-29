// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffToolsRecovery } from "@illamhelp/shared-types/messages/staffToolsRecovery";
import { staffVerification as copy } from "@illamhelp/shared-types/messages/staffVerification";
import { GrpcWebError } from "@illamhelp/media-client";
import {
  assignVerifier, getModerationDetails, listAssignments, listVerifications, reviewVerification,
  type AssignedVerification, type ModerationDetails, type ReviewAccess,
} from "@/lib/api";
import VerificationsPage from "./page";

let reviewAccess: ReviewAccess;
let operator: string;
let accessToken: string;
vi.mock("next/navigation", () => ({ usePathname: () => "/verifications" }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({
    reviewAccess, loginId: operator, accessToken, hasAdminAccess: true, signOut: vi.fn(),
    user: { userId: operator, publicUserId: "staff", roles: ["admin"] },
  }),
}));
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  assignVerifier: vi.fn(), listAssignments: vi.fn(), getModerationDetails: vi.fn(), listVerifications: vi.fn(), reviewVerification: vi.fn(),
}));

const timestamp = "2026-01-01T12:00:00Z";
const assignmentId = "ee1246a8-2991-4000-8001-b6f878be43fe";
const request: AssignedVerification = {
  assignmentId,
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
  operator = "operator";
  accessToken = "test-token";
  reviewAccess = { safety: false, safetyLead: false, badge: false, moderation: false, verification: true, assignment: false };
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

async function render(items: AssignedVerification[] = [request]) {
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
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, { assignmentId, decision: "approved", notes: undefined }, "test-token");
  expect(host.textContent).toContain(copy.approvedReceipt);
  expect(image.isConnected).toBe(false);
  expect(host.textContent).not.toContain(copy.previewOpen);
  expect(host.querySelector(".verification-evidence-grid")).toBeNull();
});

it.each(["approved", "rejected"] as const)("TC-VER-004-A shows %s history without offering a private preview", async status => {
  await render([{ ...request, status, reviewedAt: timestamp, reviewerUserId: operator, reviewerNotes: "Recorded feedback" }]);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  expect(host.textContent).toContain("Recorded feedback");
  expect(host.textContent).not.toContain(copy.previewOpen);
  expect(host.querySelector(".verification-evidence-grid")).toBeNull();
  expect(host.querySelector("textarea")).toBeNull();
  expect(getModerationDetails).not.toHaveBeenCalled();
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

const videoPreview: ModerationDetails = {
  ...preview, media: { ...preview.media, kind: "video", contentType: "video/mp4" }
};

async function confirmPlayback(index = 0) {
  const choices = [...host.querySelectorAll("button")].filter(node => node.textContent?.trim() === copy.previewOpen);
  await act(async () => choices[index].click());
  const video = host.querySelector<HTMLVideoElement>(".verification-review-panel video")!;
  const checkbox = host.querySelector<HTMLInputElement>('.verification-review-panel input[type="checkbox"]')!;
  Object.defineProperties(video, {
    readyState: { value: video.HAVE_CURRENT_DATA }, videoWidth: { value: 320 },
    videoHeight: { value: 180 }, paused: { value: false }
  });
  await act(async () => { video.dispatchEvent(new Event("loadedmetadata")); });
  expect(checkbox.disabled).toBe(true);
  expect(button(copy.approve).disabled).toBe(true);
  await act(async () => {
    video.dispatchEvent(new Event("playing"));
    video.currentTime = 0.2;
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(checkbox.disabled).toBe(false);
  expect(button(copy.approve).disabled).toBe(true);
  await act(async () => checkbox.click());
  return video;
}

it("TC-VER-007-B binds playback to the reviewed video while requiring the other document too", async () => {
  const mixed = { ...request, documentMediaIds: ["doc", "photo"] };
  vi.mocked(getModerationDetails).mockResolvedValueOnce(videoPreview)
    .mockResolvedValueOnce({ ...preview, media: { ...preview.media, id: "photo" } });
  vi.mocked(reviewVerification).mockResolvedValue({
    ...mixed, status: "approved", reviewedAt: timestamp, reviewerUserId: "operator"
  });
  await render([mixed]);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  const video = await confirmPlayback();
  expect(button(copy.approve).disabled).toBe(true);
  await act(async () => button(copy.previewOpen).click());
  expect(video.isConnected).toBe(false);
  const image = host.querySelector(".verification-review-panel img")!;
  await act(async () => { image.dispatchEvent(new Event("load")); });
  expect(button(copy.approve).disabled).toBe(false);
  await act(async () => button(copy.approve).click());
  await act(async () => button(staffTools.approve).click());
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, {
    assignmentId, decision: "approved", notes: undefined,
    reviewedVideos: [{ mediaId: "doc", reviewedSha256: videoPreview.media.checksumSha256 }]
  }, "test-token");
});

it("TC-SCR-074-B revokes a private video on a late decode error and a refresh requires new confirmation", async () => {
  vi.mocked(getModerationDetails).mockResolvedValue(videoPreview);
  await openRequest();
  const video = await confirmPlayback();
  await act(async () => button(copy.approve).click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => { video.dispatchEvent(new Event("error")); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain(staffTools.previewFailed);
  expect(button(copy.approve).disabled).toBe(true);
  await act(async () => button(copy.previewRefresh).click());
  expect(host.querySelector<HTMLInputElement>('.verification-review-panel input[type="checkbox"]')!.disabled).toBe(true);
  expect(button(copy.approve).disabled).toBe(true);
  expect(reviewVerification).not.toHaveBeenCalled();
});

it("TC-VER-007-B drops an expired video even with the preview closed and the decision dialog open", async () => {
  vi.mocked(getModerationDetails).mockResolvedValue({
    ...videoPreview, media: { ...videoPreview.media, previewUrlExpiresAt: new Date(Date.now() + 60_000).toISOString() }
  });
  await openRequest();
  const video = await confirmPlayback();
  await act(async () => button(copy.previewClose).click());
  expect(video.isConnected).toBe(false);
  await act(async () => button(copy.approve).click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain(staffTools.previewExpired);
  expect(button(copy.approve).disabled).toBe(true);
  expect(reviewVerification).not.toHaveBeenCalled();
});

it("TC-VER-006-B never carries a confirmed video between requests, including the same attachment ID", async () => {
  vi.mocked(getModerationDetails).mockResolvedValue(videoPreview);
  await render([request, { ...request, id: "second" }]);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  const video = await confirmPlayback();
  expect(button(copy.approve).disabled).toBe(false);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-second"]')!.click());
  expect(video.isConnected).toBe(false);
  expect(button(copy.approve).disabled).toBe(true);
  await act(async () => { video.dispatchEvent(new Event("timeupdate")); });
  expect(button(copy.approve).disabled).toBe(true);
  expect(reviewVerification).not.toHaveBeenCalled();
});

const assignment = {
  id: "af36ccec-0032-4423-92aa-9afae849a72a", createdAt: timestamp, revision: assignmentId,
  assignedVerifier: null
};
const assignments = { items: [assignment], limit: 20, nextCursor: null };
const assigned = { ...assignment, revision: "bf36ccec-0032-4423-92aa-9afae849a72a", assignedVerifier: "reviewer" };

async function setInput(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("TC-ADM-003-A blocks direct verification navigation for a moderator without verification duties", async () => {
  reviewAccess = { safety: false, safetyLead: false, badge: false, moderation: true, verification: false, assignment: false };
  await render();
  expect(host.textContent).toContain(staffTools.staffAccess);
  expect(host.querySelector('a[href="/verifications"]')).toBeNull();
  expect(listVerifications).not.toHaveBeenCalled();
  expect(listAssignments).not.toHaveBeenCalled();
  expect(getModerationDetails).not.toHaveBeenCalled();
});

it("TC-VER-004-A allows a supervisor to assign exactly once with no applicant or document access", async () => {
  reviewAccess = { safety: false, safetyLead: false, badge: false, moderation: false, verification: false, assignment: true };
  vi.mocked(listAssignments).mockResolvedValueOnce(assignments).mockResolvedValue({ ...assignments, items: [assigned] });
  let finish!: (value: typeof assigned) => void;
  vi.mocked(assignVerifier).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render();
  expect(host.querySelector("h1")?.textContent).toBe(copy.assignTitle);
  expect(host.textContent).not.toContain(request.userId);
  expect(host.textContent).not.toContain(request.notes);
  expect(host.querySelector(".verification-review-panel")).toBeNull();
  expect(host.textContent).toContain(copy.assignNone);
  const input = host.querySelector<HTMLInputElement>(`[data-testid="assignment-verifier-${assignment.id}"]`)!;
  const submit = host.querySelector<HTMLButtonElement>(`[data-testid="assignment-submit-${assignment.id}"]`)!;
  for (const forbidden of [" ", "STAFF"]) {
    await setInput(input, forbidden);
    expect(submit.disabled).toBe(true);
  }
  await setInput(input, " reviewer ");
  expect(submit.disabled).toBe(false);
  accessToken = "rotated";
  await act(async () => root.render(<VerificationsPage />));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe(" reviewer ");
  await act(async () => { submit.click(); submit.click(); });
  expect(submit.disabled).toBe(true);
  expect(assignVerifier).toHaveBeenCalledExactlyOnceWith(assignment.id, "reviewer", assignmentId, "rotated");
  await act(async () => { finish(assigned); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(host.textContent).toContain(copy.assignSuccess);
  expect(host.textContent).toContain("reviewer");
  expect(listAssignments).toHaveBeenCalledTimes(2);
  expect(listAssignments).toHaveBeenLastCalledWith("rotated", undefined);
  expect(listVerifications).not.toHaveBeenCalled();
  expect(getModerationDetails).not.toHaveBeenCalled();
  expect(reviewVerification).not.toHaveBeenCalled();
});

it("TC-VER-004-A paginates and rereads current assignments after an uncertain mutation", async () => {
  reviewAccess = { safety: false, safetyLead: false, badge: false, moderation: false, verification: false, assignment: true };
  vi.mocked(listAssignments).mockResolvedValueOnce({ ...assignments, nextCursor: "next" })
    .mockResolvedValueOnce({ ...assignments, items: [] }).mockResolvedValue({ ...assignments, items: [assigned] });
  vi.mocked(assignVerifier).mockRejectedValueOnce(new Error("private-marker"));
  await render();
  await act(async () => button(copy.assignMore).click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(listAssignments).toHaveBeenLastCalledWith("test-token", "next");
  await setInput(host.querySelector<HTMLInputElement>('[data-testid^="assignment-verifier-"]')!, "reviewer");
  await act(async () => button(copy.assignSubmit).click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(listAssignments).toHaveBeenCalledTimes(3);
  expect(host.textContent).toContain(copy.assignUnconfirmed);
  expect(host.textContent).not.toContain("private-marker");
  expect(button(copy.assignSubmit).disabled).toBe(true);
  expect(assignVerifier).toHaveBeenCalledTimes(1);
});

it("TC-VER-007-A sends the selected assignment on a screening rejection without claiming playback", async () => {
  vi.mocked(getModerationDetails).mockResolvedValue({
    ...videoPreview, media: { ...videoPreview.media, state: "rejected", previewUrl: "" }
  });
  const notes = "Supply a different document.";
  vi.mocked(reviewVerification).mockResolvedValue({
    ...request, status: "rejected", reviewedAt: timestamp, reviewerUserId: "operator", reviewerNotes: notes
  });
  await openRequest();
  await act(async () => button(copy.previewOpen).click());
  expect(listAssignments).not.toHaveBeenCalled();
  expect(host.querySelector("video")).toBeNull();
  await setInput(host.querySelector("textarea")!, notes);
  expect(button(copy.approve).disabled).toBe(true);
  expect(button(copy.reject).disabled).toBe(false);
  await act(async () => button(copy.reject).click());
  await act(async () => button(staffTools.reject).click());
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, {
    assignmentId, decision: "rejected", notes
  }, "test-token");
});

it("TC-ADM-003-A separates the supervisor panel from private evidence and clears a reassigned review", async () => {
  reviewAccess = { safety: false, safetyLead: false, badge: false, moderation: true, verification: true, assignment: true };
  vi.mocked(listAssignments).mockResolvedValueOnce(assignments).mockResolvedValue({ ...assignments, items: [assigned] });
  vi.mocked(assignVerifier).mockResolvedValue(assigned);
  vi.mocked(getModerationDetails).mockResolvedValue(videoPreview);
  await openRequest();
  const panel = host.querySelector<HTMLElement>('[aria-labelledby="assignment-title"]')!;
  expect(host.querySelector('a[href="#assignment-title"]')?.textContent).toBe(copy.assignTitle);
  const video = await confirmPlayback();
  await setInput(host.querySelector("textarea")!, "Private draft");
  expect(panel.querySelector("video")).toBeNull();
  expect(panel.textContent).not.toContain(request.userId);
  expect(panel.textContent).not.toContain("Private draft");
  await setInput(panel.querySelector<HTMLInputElement>("input")!, "reviewer");
  await act(async () => button(copy.assignSubmit).click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(video.isConnected).toBe(false);
  expect(listVerifications).toHaveBeenCalledTimes(2);
  expect(host.querySelector(".verification-review-panel textarea")).toBeNull();
  expect(reviewVerification).not.toHaveBeenCalled();
});

it("TC-VER-004-A discards a draft and playback when another page reports a changed assignment on the same case", async () => {
  vi.mocked(listVerifications).mockResolvedValueOnce({ items: [request], total: 2, limit: 1, nextCursor: "page" })
    .mockResolvedValueOnce({ items: [{ ...request, assignmentId: assigned.revision }], total: 1, limit: 1, nextCursor: null });
  vi.mocked(getModerationDetails).mockResolvedValue(videoPreview);
  await openRequest();
  const video = await confirmPlayback();
  await setInput(host.querySelector("textarea")!, "Earlier assignment");
  await act(async () => button(copy.loadMore).click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(video.isConnected).toBe(false);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  expect(host.querySelector("textarea")!.value).toBe("");
  expect(button(copy.approve).disabled).toBe(true);
  expect(reviewVerification).not.toHaveBeenCalled();
});

it("TC-VER-007-B sends confirmed videos in attachment order on a staff rejection", async () => {
  const second = { ...videoPreview, media: { ...videoPreview.media, id: "second", checksumSha256: "b".repeat(64) } };
  vi.mocked(getModerationDetails).mockResolvedValueOnce(second).mockResolvedValueOnce(videoPreview);
  const mixed = { ...request, documentMediaIds: ["doc", "second"] };
  const notes = "Send a clearer image.";
  vi.mocked(reviewVerification).mockResolvedValue({
    ...mixed, status: "rejected", reviewedAt: timestamp, reviewerUserId: "operator", reviewerNotes: notes
  });
  await render([mixed]);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  await setInput(host.querySelector("textarea")!, notes);
  await confirmPlayback(1);
  expect(button(copy.reject).disabled).toBe(true);
  await confirmPlayback();
  expect(button(copy.reject).disabled).toBe(false);
  await act(async () => button(copy.reject).click());
  await act(async () => button(staffTools.reject).click());
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, {
    assignmentId, decision: "rejected", notes,
    reviewedVideos: [{ mediaId: "doc", reviewedSha256: videoPreview.media.checksumSha256 },
      { mediaId: "second", reviewedSha256: second.media.checksumSha256 }]
  }, "test-token");
});

function signedDocument(id: string) {
  return {
    ...videoPreview, media: {
      ...videoPreview.media, id, previewUrl: videoPreview.media.previewUrl + "/" + id + "?issued=" + Date.now(),
      previewUrlExpiresAt: new Date(Date.now() + 60_000).toISOString()
    }
  };
}

async function advancePlayback(video: HTMLVideoElement, seconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    video.currentTime += seconds;
    video.dispatchEvent(new Event("timeupdate"));
  });
}

it("TC-ADM-002-A keeps the same private player, confirmation and draft when the login token rotates", async () => {
  vi.mocked(getModerationDetails).mockImplementation(async id => signedDocument(id));
  vi.mocked(reviewVerification).mockResolvedValue({
    ...request, status: "approved", reviewedAt: timestamp, reviewerUserId: operator
  });
  await openRequest();
  const video = await confirmPlayback();
  await setInput(host.querySelector("textarea")!, "Reviewed copy");
  await act(async () => button(copy.approve).click());
  accessToken = "rotated";
  await act(async () => root.render(<VerificationsPage />));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(host.querySelector("video")).toBe(video);
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  expect(host.querySelector("textarea")?.value).toBe("Reviewed copy");
  expect(document.body.textContent).toContain(copy.approveEffect);
  await advancePlayback(video, 46);
  expect(getModerationDetails).toHaveBeenLastCalledWith("doc", "rotated", request.id);
  await act(async () => button(staffTools.approve).click());
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, {
    assignmentId, decision: "approved", notes: "Reviewed copy",
    reviewedVideos: [{ mediaId: "doc", reviewedSha256: videoPreview.media.checksumSha256 }]
  }, "rotated");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(listVerifications).toHaveBeenLastCalledWith(expect.anything(), "rotated");
});

it("TC-VER-007-B rechecks only opened, confirmed documents while reviewing five full-length videos", { timeout: 20_000 }, async () => {
  const ids = ["one", "two", "three", "four", "five"];
  const mixed = { ...request, documentMediaIds: ids };
  vi.mocked(getModerationDetails).mockImplementation(async id => signedDocument(id));
  vi.mocked(reviewVerification).mockResolvedValue({
    ...mixed, status: "approved", reviewedAt: timestamp, reviewerUserId: "operator"
  });
  await render([mixed]);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  for (let index = 0; index < ids.length; index++) {
    const video = await confirmPlayback(index);
    const source = video.src;
    for (let tick = 0; tick < 4; tick++) await advancePlayback(video, 15);
    expect(video.isConnected).toBe(true);
    expect(video.src).toBe(source);
    for (const [id, token, caseId] of vi.mocked(getModerationDetails).mock.calls) {
      expect(ids.slice(0, index + 1)).toContain(id);
      expect(token).toBe("test-token");
      expect(caseId).toBe(request.id);
    }
    await act(async () => button(copy.previewClose).click());
  }
  expect(button(copy.approve).disabled).toBe(false);
  await act(async () => button(copy.approve).click());
  await act(async () => button(staffTools.approve).click());
  expect(reviewVerification).toHaveBeenCalledExactlyOnceWith(request.id, {
    assignmentId, decision: "approved", notes: undefined,
    reviewedVideos: ids.map(mediaId => ({ mediaId, reviewedSha256: videoPreview.media.checksumSha256 }))
  }, "test-token");
});

it("TC-VER-007-B limits renewals during note edits and requires a fresh manual review after expiry", async () => {
  vi.mocked(getModerationDetails).mockImplementation(async id => signedDocument(id));
  await openRequest();
  await confirmPlayback();
  await act(async () => button(copy.previewClose).click());
  for (let index = 1; index <= 9; index++) {
    if (index === 6) {
      accessToken = "rotated";
      await act(async () => root.render(<VerificationsPage />));
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
    await setInput(host.querySelector("textarea")!, "Review notes " + index);
    expect(getModerationDetails).toHaveBeenCalledTimes(1 + Math.min(index, 8));
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(button(copy.approve).disabled).toBe(true);
  expect(host.textContent).toContain(staffTools.previewExpired);
  const video = await confirmPlayback();
  await advancePlayback(video, 46);
  expect(getModerationDetails).toHaveBeenCalledTimes(11);
  expect(button(copy.approve).disabled).toBe(false);
});

it.each(["manual", "automatic"])("TC-VER-004-A clears notes and the queue after a %s recheck returns NOT_FOUND", async method => {
  vi.mocked(getModerationDetails).mockImplementation(async id => signedDocument(id));
  await openRequest();
  const video = await confirmPlayback();
  await setInput(host.querySelector("textarea")!, "Confidential review");
  vi.mocked(getModerationDetails).mockRejectedValueOnce(new GrpcWebError(5));
  vi.mocked(listVerifications).mockResolvedValue({ items: [], total: 0, limit: 100, nextCursor: null });
  if (method === "manual") await act(async () => button(copy.previewRefresh).click());
  else await advancePlayback(video, 46);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(video.isConnected).toBe(false);
  expect(host.textContent).not.toContain(request.userId);
  expect(host.querySelector("textarea")).toBeNull();
  expect(listVerifications).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain(staffTools.missing);
  vi.mocked(listVerifications).mockResolvedValue({ items: [request], total: 1, limit: 100, nextCursor: null });
  await act(async () => button(copy.refresh).click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="verification-review-req"]')!.click());
  expect(host.querySelector("textarea")!.value).toBe("");
  expect(button(copy.approve).disabled).toBe(true);
});

it.each(["expiry", "account", "duty"])("TC-VER-004-A ignores delayed renewal after %s changes", async boundary => {
  vi.mocked(getModerationDetails).mockImplementation(async id => signedDocument(id));
  await openRequest();
  const video = await confirmPlayback();
  let resolve!: (details: ModerationDetails) => void;
  vi.mocked(getModerationDetails).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await advancePlayback(video, 46);
  expect(button(copy.approve).disabled).toBe(true);
  if (boundary === "expiry") await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  else {
    if (boundary === "account") operator = "replacement";
    else reviewAccess = { ...reviewAccess, verification: false };
    await act(async () => root.render(<VerificationsPage />));
  }
  await act(async () => { resolve(signedDocument("doc")); });
  expect(video.isConnected).toBe(false);
  expect(host.querySelector("video")).toBeNull();
  expect(host.querySelector<HTMLButtonElement>('[data-testid="verification-approve-req"]')?.disabled).not.toBe(false);
  expect(reviewVerification).not.toHaveBeenCalled();
  expect(getModerationDetails).toHaveBeenCalledTimes(2);
});
