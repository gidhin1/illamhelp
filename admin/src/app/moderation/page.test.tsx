// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { staffModeration as copy } from "@illamhelp/shared-types/messages/staffModeration";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import {
  ApiRequestError, getModerationDetails, listModerationQueue, processModerationQueue, reviewMedia,
  type ModerationDetails, type ModerationQueueItem
} from "@/lib/api";
import ModerationPage from "./page";

let accessToken: string;
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/RequireAdminSession", () => ({
  RequireAdminSession: ({ children }: { children: ReactNode }) => children
}));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken, reviewAccess: { moderation: true } })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(),
  listModerationQueue: vi.fn(), getModerationDetails: vi.fn(), processModerationQueue: vi.fn(), reviewMedia: vi.fn()
}));

const privateMarker = "private-marker";
const createdAt = "2026-12-28T09:00:00Z";
const file = {
  ownerUserId: "member", purpose: "job", kind: "video", contentType: "video/mp4", fileSizeBytes: 1536
} as const;
const item: ModerationQueueItem = {
  ...file, mediaId: "upload", ownerDisplayName: "علی", mediaState: "human_review_pending",
  moderationCreatedAt: createdAt, moderationJobId: "review", stage: "human_review", status: "pending", reasonCode: privateMarker
};
const job = { mediaAssetId: item.mediaId, assignedModeratorUserId: null, createdAt, completedAt: null, reasonCode: null };
const details: ModerationDetails = {
  media: {
    ...file, id: item.mediaId, profileUserId: null, jobId: "job", bucketName: privateMarker, objectKey: privateMarker,
    state: item.mediaState, createdAt, updatedAt: createdAt, checksumSha256: "a".repeat(64), moderationReasonCodes: [],
    aiScores: null, previewUrl: "https://media.example.test/upload", previewUrlExpiresAt: "2099-01-01T00:00:00Z"
  },
  moderationJobs: [
    { ...job, id: "scan", stage: "ai_review", status: "approved", reasonCode: privateMarker, details: {
      malwareCheck: "clean", videoAudio: "spoken_contact_candidate", videoAudioFlaggedSeconds: "1.25",
      videoAudioDetector: "whisper.cpp", videoFrameCount: "4", videoFlaggedSeconds: "2.00,4.20",
      videoVisualFlaggedSeconds: "2.00," + privateMarker, visualDetector: "Falconsai · " + privateMarker,
      videoFrames: privateMarker, videoVisualFrameCount: privateMarker, transcript: privateMarker
    } },
    { ...job, id: "review", stage: "human_review", status: "pending", details: {} }
  ]
};

const original = { ...copy };
let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  accessToken = "staff";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(listModerationQueue).mockResolvedValue({ items: [item], limit: 100, total: 1, nextCursor: null });
  vi.mocked(getModerationDetails).mockResolvedValue(details);
  await act(async () => root.render(<ModerationPage />));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(copy, original);
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const click = (id: string) => act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());

it("TC-LNG-004-A TC-LNG-004-B renders known checks, counts, and time hints without private scanner values", async () => {
  expect(host.querySelector('[data-testid="moderation-queue-count"]')?.textContent).toBe(copy.queueCount({ shown: 1, count: 1 }));
  expect(host.querySelector("bdi")?.textContent).toBe(item.ownerDisplayName);
  await click("moderation-review-upload");
  const text = host.textContent!;
  expect(text).toContain(copy.humanReviewPending);
  expect(text).toContain(copy.unknownReason);
  expect(text).toContain(copy.detailClean);
  expect(text).toContain(copy.detailSpokenContact);
  expect(text).toContain(copy.detailSampleCount({ count: 4 }));
  expect(text).toContain(copy.detailListen({ time: "1.25" }));
  expect(text).toContain(copy.detailSpeechDetector({ name: "whisper.cpp" }));
  expect(text).toContain(copy.detailFrameFlags({ times: "2.00s, 4.20s" }));
  expect(text).toContain(copy.detailUnavailable);
  expect(text).not.toMatch(/private-marker|spoken_contact_candidate|human_review_pending|ai_review/);
  expect(host.querySelector('option[value="policy_contact_details"]')?.textContent).toBe(copy.contactDetails);
  expect(host.querySelector('option[value="technical_video_too_long"]')).toBeNull();
});

it("TC-MOD-007-A names an overlong video in the rejected queue and processing history without offering a decision", async () => {
  const reasonCode = "technical_video_too_long";
  const rejected: ModerationQueueItem = {
    ...item, moderationJobId: "scan", stage: "ai_review", status: "rejected", mediaState: "rejected", reasonCode
  };
  vi.mocked(listModerationQueue).mockResolvedValue({ items: [rejected], limit: 100, total: 1, nextCursor: null });
  vi.mocked(getModerationDetails).mockResolvedValue({
    media: { ...details.media, state: "rejected", moderationReasonCodes: [reasonCode], previewUrl: "" },
    moderationJobs: [{ ...job, id: "scan", stage: "ai_review", status: "rejected", reasonCode, details: {} }]
  });
  const filter = host.querySelector<HTMLSelectElement>('[data-testid="moderation-status-filter"]')!;
  await act(async () => {
    filter.value = "rejected";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const label = "Video longer than 60 seconds";
  expect(host.querySelector('[data-testid="moderation-review-upload"]')?.textContent).toContain(label);
  await click("moderation-review-upload");
  expect(host.querySelector(".admin-review-job-log-row")?.textContent).toContain(label);
  expect(host.textContent).not.toContain(reasonCode);
  expect(host.querySelector('[data-testid="moderation-approve"]')).toBeNull();
  expect(host.querySelector('[data-testid="moderation-reject"]')).toBeNull();
});

it("TC-LNG-004-A keeps detail errors private and permits a retry", async () => {
  vi.mocked(getModerationDetails).mockRejectedValueOnce(new ApiRequestError(privateMarker, 503, privateMarker));
  await click("moderation-review-upload");
  expect(host.textContent).toContain(copy.detailLoadFailed);
  expect(host.textContent).not.toContain(privateMarker);
  const retry = [...host.querySelectorAll("button")].find(button => button.textContent === copy.detailRetry)!;
  await act(async () => retry.click());
  expect(host.textContent).toContain(copy.detailScreening);
});

const approve = () => host.querySelector<HTMLButtonElement>('[data-testid="moderation-approve"]')!;
const confirmation = () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

async function openVideo() {
  await click("moderation-review-upload");
  const preview = [...host.querySelectorAll("button")].find(button => button.textContent === copy.detailPreview)!;
  await act(async () => preview.click());
  const video = host.querySelector("video")!;
  Object.defineProperties(video, {
    readyState: { writable: true, value: video.HAVE_METADATA },
    videoWidth: { value: 320 }, videoHeight: { value: 180 }, paused: { value: false }
  });
  await act(async () => { video.dispatchEvent(new Event("loadedmetadata")); });
  expect(confirmation().disabled).toBe(true);
  expect(approve().disabled).toBe(true);
  return video;
}

async function confirmVideo() {
  const video = await openVideo();
  await act(async () => {
    Object.defineProperty(video, "readyState", { value: video.HAVE_CURRENT_DATA });
    video.dispatchEvent(new Event("playing"));
    video.currentTime = 0.3;
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(confirmation().disabled).toBe(false);
  expect(approve().disabled).toBe(true);
  await act(async () => confirmation().click());
  expect(approve().disabled).toBe(false);
  return video;
}

it("TC-ADM-002-A preserves the live moderation review on rotation and uses the new token for the decision", async () => {
  vi.mocked(reviewMedia).mockResolvedValue({ ...details.media, state: "approved" });
  const video = await confirmVideo();
  await click("moderation-approve");
  accessToken = "rotated";
  await act(async () => root.render(<ModerationPage />));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(host.querySelector("video")).toBe(video);
  expect(confirmation().checked).toBe(true);
  expect(getModerationDetails).toHaveBeenCalledTimes(2);
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(button => button.textContent === staffTools.approve)!;
  await act(async () => confirm.click());
  expect(reviewMedia).toHaveBeenCalledExactlyOnceWith(item.mediaId, {
    decision: "approved", reviewedSha256: details.media.checksumSha256, playbackConfirmed: true,
    notes: undefined, reasonCode: undefined
  }, "rotated");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(listModerationQueue).toHaveBeenLastCalledWith("rotated", expect.anything());
});

it("TC-MOD-004-A blocks metadata, missing decoded frames, stationary playback and seeks", async () => {
  const video = await openVideo();
  await act(async () => {
    video.dispatchEvent(new Event("playing"));
    video.currentTime = 0.1;
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(confirmation().disabled).toBe(true);
  await act(async () => {
    Object.defineProperty(video, "readyState", { value: video.HAVE_CURRENT_DATA });
    video.dispatchEvent(new Event("playing"));
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(confirmation().disabled).toBe(true);
  await act(async () => {
    video.dispatchEvent(new Event("seeking"));
    video.currentTime = 8;
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(confirmation().disabled).toBe(true);
  expect(approve().disabled).toBe(true);
  expect(reviewMedia).not.toHaveBeenCalled();
});

it("TC-SCR-074-B revokes confirmation on unchecking or a delayed video failure during approval", async () => {
  const video = await confirmVideo();
  await act(async () => confirmation().click());
  expect(approve().disabled).toBe(true);
  await act(async () => confirmation().click());
  await click("moderation-approve");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => { video.dispatchEvent(new Event("error")); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain(staffTools.previewFailed);
  expect(approve().disabled).toBe(true);
  expect(reviewMedia).not.toHaveBeenCalled();
});

it("TC-MOD-004-A rechecks expiry even when the confirmation timer was suspended", async () => {
  const expires = Date.now() + 60_000;
  vi.mocked(getModerationDetails).mockResolvedValue({
    ...details, media: { ...details.media, previewUrlExpiresAt: new Date(expires).toISOString() }
  });
  await confirmVideo();
  await click("moderation-approve");
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(button => button.textContent === staffTools.approve)!;
  vi.setSystemTime(expires);
  await act(async () => confirm.click());
  expect(reviewMedia).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(approve().disabled).toBe(true);
});

it("TC-SCR-074-B requires fresh play after switching queue cases with identical video checksums", async () => {
  const other = { ...item, mediaId: "other", moderationJobId: "other-review" };
  vi.mocked(listModerationQueue).mockResolvedValue({ items: [item, other], limit: 100, total: 2, nextCursor: null });
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === copy.queueRefresh)!.click());
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const first = await confirmVideo();
  vi.mocked(getModerationDetails).mockResolvedValue({
    ...details, media: { ...details.media, id: other.mediaId },
    moderationJobs: [{ ...job, id: other.moderationJobId, mediaAssetId: other.mediaId, stage: "human_review", status: "pending", details: {} }]
  });
  await click("moderation-review-other");
  expect(first.isConnected).toBe(false);
  expect(approve().disabled).toBe(true);
  expect(reviewMedia).not.toHaveBeenCalled();
});

it("TC-LNG-004-C blocks checks and decisions if packaged wording changes after preview", async () => {
  await confirmVideo();
  await click("moderation-approve");
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(button => button.textContent === staffTools.approve)!;
  Object.assign(copy, { detailApproveEffect: "changed" });
  await act(async () => confirm.click());
  await click("moderation-process-pending");
  expect(reviewMedia).not.toHaveBeenCalled();
  expect(processModerationQueue).not.toHaveBeenCalled();
  Object.assign(copy, original);
  vi.mocked(reviewMedia).mockResolvedValue({ ...details.media, state: "approved" });
  await act(async () => confirm.click());
  expect(reviewMedia).toHaveBeenCalledWith(item.mediaId, {
    decision: "approved", reviewedSha256: details.media.checksumSha256, playbackConfirmed: true, notes: undefined, reasonCode: undefined
  }, "staff");
});

function signedUpload() {
  return {
    ...details, media: {
      ...details.media, previewUrl: details.media.previewUrl + "?issued=" + Date.now(),
      previewUrlExpiresAt: new Date(Date.now() + 60_000).toISOString()
    }
  };
}

it("TC-MOD-004-A reauthorizes an advancing minute-long video without replacing its player or confirming it", async () => {
  vi.mocked(getModerationDetails).mockImplementation(async () => signedUpload());
  const video = await openVideo();
  const source = video.src;
  await act(async () => {
    Object.defineProperty(video, "readyState", { value: video.HAVE_CURRENT_DATA });
    video.dispatchEvent(new Event("playing"));
    await vi.advanceTimersByTimeAsync(46_000);
    video.currentTime = 46;
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(getModerationDetails).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(host.querySelector("video")).toBe(video);
  expect(video.src).toBe(source);
  expect(approve().disabled).toBe(true);
  await act(async () => confirmation().click());
  expect(approve().disabled).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
  expect(approve().disabled).toBe(true);
  expect(host.textContent).toContain(staffTools.previewExpired);
  expect(getModerationDetails).toHaveBeenCalledTimes(3);
});

it("TC-MOD-004-A rejects a changed review copy and ignores playback in a hidden tab", async () => {
  vi.mocked(getModerationDetails).mockImplementation(async () => signedUpload());
  const video = await confirmVideo();
  await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  try {
    await act(async () => {
      video.currentTime = 46;
      video.dispatchEvent(new Event("timeupdate"));
    });
    expect(getModerationDetails).toHaveBeenCalledTimes(2);
  } finally {
    visibility.mockRestore();
  }
  const next = signedUpload();
  next.media.checksumSha256 = "c".repeat(64);
  vi.mocked(getModerationDetails).mockResolvedValueOnce(next);
  await act(async () => {
    video.currentTime = 47;
    video.dispatchEvent(new Event("timeupdate"));
  });
  expect(getModerationDetails).toHaveBeenCalledTimes(3);
  expect(host.textContent).toContain(copy.detailChanged);
  expect(video.isConnected).toBe(false);
  expect(approve()).toBeNull();
  expect(reviewMedia).not.toHaveBeenCalled();
});
