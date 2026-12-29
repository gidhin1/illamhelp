// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MediaUploadPanel, pendingReviewMedia } from "../src/MediaUploadPanel";

// Keep the panel and its review state real. Only native host controls use DOM stand-ins.
vi.mock("react-native", () => ({
  View: ({ children, testID }) => h("div", { "data-testid": testID }, children),
  Text: ({ children }) => h("span", null, children),
  Image: () => null,
  ScrollView: ({ children }) => children
}));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label),
  Banner: ({ message }) => h("span", null, message),
  StatusLabel: ({ label }) => h("span", null, label)
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));

const photo = {
  id: "owner-photo", kind: "image", state: "rejected", purpose: "job", appealEligible: false,
  createdAt: "2026-12-08T00:00:00Z", objectKey: "private-storage/owner-photo",
  rejectionReasonCode: "policy_private_information",
  rejectionMessage: "This photo shows private information. Cover it and upload it again."
};
const video = {
  ...photo, id: "owner-video", kind: "video", objectKey: "private-storage/owner-video",
  rejectionReasonCode: "policy_contact_details",
  rejectionMessage: "This video shows contact details near 0:15. Cover them and upload it again."
};
const mismatch = {
  ...photo, id: "mismatch", appealEligible: true, objectKey: "private-storage/mismatch",
  rejectionReasonCode: "technical_photo_format_mismatch",
  rejectionMessage: "The file does not match its photo format. Export it again as JPEG, PNG, or WebP and retry."
};
const button = label => [...globalThis.document.querySelectorAll("button")].find(el => el.textContent === label);
const content = () => globalThis.document.body.textContent;
const requestReview = vi.fn();
let root;
const show = assets => act(async () => root.render(h(MediaUploadPanel, {
  testID: "job-media", title: "Job photos and videos", description: "Add work samples",
  pickLabel: "Choose job photos or videos", uploadLabel: "Upload for review",
  pickedFiles: [], uploading: false, error: null, success: null,
  pendingItems: pendingReviewMedia(assets), rejectedItems: assets.filter(asset => asset.state === "rejected"),
  onRequestReview: requestReview, onPick: vi.fn(), onClear: vi.fn(), onUpload: vi.fn()
})));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(globalThis.document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("TC-MOD-011-A restores the correct owner reasons on remount and drops superseded advice", async () => {
  for (const assets of [[photo, video], [video, photo]]) {
    await show(assets);
    const rows = globalThis.document.querySelectorAll('[data-testid="job-media-rejected"] > div');
    expect(rows).toHaveLength(2);
    for (const [index, item] of assets.entries()) {
      const row = rows[index].textContent;
      expect(row).toContain(item.kind === "video" ? "Video was not approved" : "Photo was not approved");
      expect(row).toContain(item.rejectionMessage);
      expect(row).not.toContain(item.kind === "video" ? photo.rejectionMessage : video.rejectionMessage);
    }
    expect(content()).not.toMatch(/private-storage|owner-video|owner-photo|policy_/);
    expect(button("Request review")).toBeUndefined();
    await act(async () => root.render(null));
  }
  await show([video]);
  const untimed = "This video shows contact details. Cover them and upload it again.";
  await show([{ ...video, rejectionMessage: untimed }]);
  expect(content()).toContain(untimed);
  expect(content()).not.toContain("0:15");
  await show([{ ...video, state: "approved" }]);
  expect(content()).not.toMatch(/Rejected uploads|contact details|0:15/);
});

it("TC-MED-006-B preserves appeal eligibility when the last public slot is taken", async () => {
  requestReview.mockRejectedValueOnce(Object.assign(new Error("private queue data"), { statusCode: 429 }))
    .mockResolvedValueOnce(undefined);
  await show([mismatch]);
  await act(async () => button("Request review").click());
  expect(content()).toContain("We couldn’t queue your review. Wait for a review to finish or try again later.");
  expect(content()).not.toContain("private queue data");
  expect(content()).toContain(mismatch.rejectionMessage);
  await act(async () => button("Request review").click());
  expect(requestReview.mock.calls).toEqual([[mismatch.id], [mismatch.id]]);
  expect(content()).toContain("Review requested.");
  expect(content()).not.toContain("We couldn’t queue");
});

it("TC-MOD-011-A offers review only for the eligible upload and clears the reason after appeal", async () => {
  let resolve;
  requestReview.mockRejectedValueOnce(new Error("private reviewer note"))
    .mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await show([video, mismatch]);
  expect(content()).toContain(mismatch.rejectionMessage);
  expect(button("Request review").parentElement.textContent).toContain(mismatch.rejectionMessage);
  await act(async () => button("Request review").click());
  expect(content()).toContain("We couldn’t request a review. Try again.");
  expect(content()).not.toContain("private reviewer note");
  await act(async () => button("Request review").click());
  expect(button("Requesting review…").disabled).toBe(true);
  await act(async () => button("Requesting review…").click());
  expect(requestReview.mock.calls).toEqual([[mismatch.id], [mismatch.id]]);
  await act(async () => resolve());
  const appealed = { ...mismatch, state: "appeal_pending", appealEligible: false };
  await show([video, appealed]);
  expect(content()).toContain("Your upload stays hidden while we review it.");
  expect(content()).toContain(video.rejectionMessage);
  expect(content()).not.toContain(mismatch.rejectionMessage);
  expect(button("Request review")).toBeUndefined();
  await act(async () => root.render(null));
  await show([appealed]);
  expect(content()).toContain("Review requested");
  expect(content()).not.toMatch(/private-storage|0:15|Rejected uploads|photo format|Your upload stays hidden/);
  expect(button("Request review")).toBeUndefined();
});
