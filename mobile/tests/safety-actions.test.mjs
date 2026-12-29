// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SafetyActions } from "../src/SafetyActions";
import { MediaPreviewList } from "../src/MediaPreviewList";
import { createAppStyles } from "../src/styles";
import { buildTheme } from "../src/theme";
import { LegalHelpContent, LegalHelpScreen } from "../src/screens/LegalHelpScreen";
import { ApiRequestError, blockMember, listSafetyReports, reportSafety } from "../src/api";

// Exercise the native component's state transitions. The host controls here are
// lightweight stand-ins, so device layout and screen readers still need device QA.
vi.mock("react-native", () => ({
  View: ({ children, accessibilityLabel }) => h("div", { "aria-label": accessibilityLabel }, children),
  Text: ({ children }) => h("span", null, children),
  Modal: ({ visible, children }) => visible ? children : null,
  StyleSheet: { create: definition => definition },
  ScrollView: ({ children }) => children,
  Image: ({ accessible, source }) => h("img", { src: source.uri, "aria-hidden": accessible === false }),
  Pressable: ({ children, disabled, onPress, accessibilityLabel, accessibilityRole }) =>
    h("button", { disabled, onClick: onPress, "aria-label": accessibilityLabel, role: accessibilityRole }, children)
}));
vi.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label),
  Banner: ({ message }) => h("span", null, message),
  StatusLabel: ({ label }) => h("span", null, label),
  SectionCard: ({ title, children }) => h("section", null, title, children),
  InputField: ({ value, editable, onChangeText, onBlur, label }) => h("textarea", {
    value, disabled: !editable, onBlur, "aria-label": label, onChange: event => onChangeText(event.target.value)
  })
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}), useAppTheme: () => ({ colors: {} }) }));
vi.mock("../src/api", () => ({
  ApiRequestError: class extends Error {},
  formatDate: iso => iso,
  listSafetyReports: vi.fn(),
  reportSafety: vi.fn(),
  blockMember: vi.fn()
}));

const onBlocked = vi.fn();
const onSessionInvalid = vi.fn();
const receipt = { id: "673c446f-2d79-4d87-a939-c8c34a1ce102", status: "received", createdAt: "2026-12-08T00:00:00Z" };
const target = {
  accessToken: "actor", onSessionInvalid, subjectType: "member", subjectId: "member_42",
  label: "Report member", block: { userId: "member_42", name: "Test member", onBlocked }
};
let root;
const button = label => [...globalThis.document.querySelectorAll("button")].find(item => item.textContent === label);
const press = label => act(async () => button(label).click());
const showHelp = (accessToken = "actor") => act(async () => root.render(h(LegalHelpScreen, {
  accessToken, onSessionInvalid, onOpen: vi.fn()
})));
const field = label => globalThis.document.querySelector(`textarea[aria-label="${label}"]`);
const edit = (label, value) => act(async () => {
  const input = field(label);
  Object.getOwnPropertyDescriptor(globalThis.HTMLTextAreaElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
});

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(globalThis.document.body);
  await act(async () => root.render(h(SafetyActions, target)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("TC-SUP-002-A requires a reason, locks an uncertain filing and shows a selectable reference after retry", async () => {
  reportSafety.mockRejectedValueOnce(new Error("private error")).mockResolvedValueOnce({ ...receipt, status: "in_review" });
  await press("Report member");
  expect(globalThis.document.body.textContent).toContain("emergency services");
  expect(button("Send report").disabled).toBe(true);
  await press("Harassment or abuse");
  await press("Send report");
  expect(globalThis.document.body.textContent).not.toContain("private error");
  expect(button("Something else").disabled).toBe(true);
  expect(globalThis.document.querySelector("textarea").disabled).toBe(true);
  await press("Retry report");
  expect(reportSafety.mock.calls[0]).toEqual(reportSafety.mock.calls[1]);
  expect(globalThis.document.body.textContent).toContain(receipt.id);
  expect(globalThis.document.body.textContent).toContain("Review in progress");
  expect(globalThis.document.body.textContent).not.toContain("Report received");
  expect(button("Send report")).toBeUndefined();
  await press("Done");
  expect(blockMember).not.toHaveBeenCalled();
  expect(button("Block member")).toBeTruthy();
});

it("TC-PPL-010-A requires confirmation and never submits a report while blocking", async () => {
  await press("Block member");
  expect(globalThis.document.body.textContent).toContain("Assigned jobs stay available");
  await press("Cancel");
  expect(blockMember).not.toHaveBeenCalled();
  await press("Block member");
  await press("Block member");
  expect(blockMember).toHaveBeenCalledWith("member_42", "actor");
  expect(onBlocked).toHaveBeenCalledOnce();
  expect(reportSafety).not.toHaveBeenCalled();
  expect(button("Report member")).toBeTruthy();
});

it("TC-SUP-002-A keeps a report bound to the selected media ID across gallery reordering", async () => {
  const video = { id: "video-id", kind: "video", state: "approved", purpose: "job", fileSizeBytes: 500 };
  const photo = { ...video, id: "photo-id", kind: "image" };
  const show = (items, reporting) => act(async () => root.render(h(MediaPreviewList, { items, reporting, deferVideo: true })));
  const session = { accessToken: "actor", onSessionInvalid };
  await show([video]);
  expect(button("Report video")).toBeUndefined();
  await show([{ ...video, purpose: "verification_document" }, { ...photo, state: "rejected" }], session);
  expect(button("Report video")).toBeUndefined();
  expect(button("Report photo")).toBeUndefined();
  await show([photo, video], session);
  await press("Report video");
  await press("Sharing private information");
  await show([video, photo], session);
  reportSafety.mockResolvedValueOnce(receipt);
  await press("Send report");
  expect(reportSafety).toHaveBeenCalledWith({
    subjectType: "media", subjectId: video.id, reason: "privacy", details: ""
  }, "actor");
  expect(blockMember).not.toHaveBeenCalled();
});

it("TC-MED-014-A groups each photo and its caption in one action, separate from reporting and video controls", async () => {
  const photo = { id: "photo-id", kind: "image", state: "approved", purpose: "job", fileSizeBytes: 500, downloadUrl: "photo.jpg" };
  const video = { ...photo, id: "video-id", kind: "video", downloadUrl: "clip.mp4" };
  await act(async () => root.render(h(MediaPreviewList, {
    items: [photo, video], reporting: { accessToken: "actor", onSessionInvalid }
  })));
  const actions = globalThis.document.querySelectorAll('[role="button"][aria-label^="Open full size: job photo"]');
  expect(actions).toHaveLength(1);
  expect(actions[0].textContent).toBe("Open full size");
  const image = actions[0].querySelector('img[aria-hidden="true"]');
  expect(image).toBeTruthy();
  expect(button("Report photo")).toBeTruthy();
  expect(actions[0].contains(button("Report photo"))).toBe(false);
  await act(async () => image.click());
  expect(globalThis.document.querySelector('[aria-label="Photo viewer"]')).toBeTruthy();
  await press("Close");
  await act(async () => actions[0].querySelector("span").click());
  expect(globalThis.document.querySelector('[aria-label="Photo viewer"]')).toBeTruthy();
  await press("Close");
  const open = [...globalThis.document.querySelectorAll("button")].filter(item => item.textContent === "Open full size");
  expect(open).toHaveLength(2);
  await act(async () => open[1].click());
  expect(globalThis.document.querySelector('[aria-label="Video viewer"]')).toBeTruthy();
});

it.each(["light", "dark"])("TC-MED-014-A keeps the %s photo caption opaque, high contrast and free to grow", mode => {
  const { mediaPhotoAction, mediaPhotoCaption } = createAppStyles(buildTheme(mode));
  const luminance = hex => {
    expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
    const [red, green, blue] = hex.slice(1).match(/../g).map(value => {
      const channel = parseInt(value, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const fg = luminance(mediaPhotoCaption.color);
  const bg = luminance(mediaPhotoAction.backgroundColor);
  expect((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)).toBeGreaterThanOrEqual(4.5);
  for (const style of [mediaPhotoAction, mediaPhotoCaption]) {
    expect(style.position).not.toBe("absolute");
    expect(style.height).toBeUndefined();
    expect(style.maxHeight).toBeUndefined();
  }
});

it("TC-SES-005-B keeps an open preview on the selected asset and dismisses it when access changes", async () => {
  const photo = { id: "photo-id", kind: "image", state: "approved", purpose: "profile", fileSizeBytes: 500 };
  const video = { ...photo, id: "video-id", kind: "video" };
  const show = items => act(async () => root.render(h(MediaPreviewList, { items, deferVideo: true })));
  const viewer = () => globalThis.document.querySelector('[aria-label$=" viewer"]')?.getAttribute("aria-label");
  await show([photo, video]);
  await press("Open full size");
  expect(viewer()).toBe("Photo viewer");
  await show([video, photo]);
  expect(viewer()).toBe("Photo viewer");
  await show([video]);
  expect(button("Close")).toBeUndefined();
  await show([photo, video]);
  expect(button("Close")).toBeUndefined();
});

it("TC-HLP-004-A keeps report actions out of signed-out Help and loads no receipts before a deliberate request", async () => {
  await act(async () => root.render(h(LegalHelpContent, { compact: true, onScrollTo: vi.fn() })));
  expect(button("Report a concern")).toBeUndefined();
  expect(button("My reports")).toBeUndefined();
  await showHelp();
  expect(button("My reports")).toBeTruthy();
  await press("Report a concern");
  await press("Cancel");
  expect(reportSafety).not.toHaveBeenCalled();
  expect(listSafetyReports).not.toHaveBeenCalled();
});

it.each([
  ["Member", "Member ID", "member", "m".repeat(64)],
  ["Job", "Job ID", "job", "673c446f-2d79-4d87-a939-c8c34a1ce102"],
  ["Photo or video", "Media ID", "media", "673c446f-2d79-4d87-a939-c8c34a1ce103"],
  ["Invitation or application", "Invitation or application ID", "interaction", "673c446f-2d79-4d87-a939-c8c34a1ce104"]
])("TC-SUP-002-A files a removed or blocked %s by saved ID with a locked retry", async (label, input, subjectType, subjectId) => {
  await showHelp();
  await press("Report a concern");
  await edit("Member ID", "previous");
  if (subjectType !== "member") {
    await press(label);
    expect(field(input).value).toBe("");
  }
  await press("Something else");
  await edit(input, "https://private.invalid");
  await act(async () => field(input).dispatchEvent(new globalThis.FocusEvent("focusout", { bubbles: true })));
  expect(button("Send report").disabled).toBe(true);
  expect(globalThis.document.body.textContent).toContain(subjectType === "member" ? "3 to 64" : "36-character");
  await edit(input, ` ${subjectId} `);
  await edit("Details (optional)", "private note");
  reportSafety.mockRejectedValueOnce(new Error("raw response")).mockResolvedValueOnce(receipt);
  await press("Send report");
  expect(field(input).disabled).toBe(true);
  expect(button("Member").disabled).toBe(true);
  expect(button("Job").disabled).toBe(true);
  expect(globalThis.document.body.textContent).not.toContain("raw response");
  await press("Retry report");
  expect(reportSafety).toHaveBeenCalledWith({ subjectType, subjectId, reason: "other", details: "private note" }, "actor");
  expect(reportSafety.mock.calls[1]).toEqual(reportSafety.mock.calls[0]);
  expect(globalThis.document.body.textContent).toContain("Report received");
  expect(globalThis.document.body.textContent).toContain("Help under My reports");
  expect(field(input)).toBeNull();
  await press("Done");
  expect(listSafetyReports).not.toHaveBeenCalled();
  expect(blockMember).not.toHaveBeenCalled();
});

it.each([
  ["received", "Received"],
  ["in_review", "Review in progress"],
  ["escalated", "Escalated"],
  ["closed", "Closed"],
])("TC-HLP-004-A separates %s from the filing date and clears the history on close", async (status, label) => {
  listSafetyReports.mockResolvedValueOnce({ items: [{ ...receipt, status }], nextCursor: null });
  await showHelp();
  await press("My reports");
  expect(globalThis.document.body.textContent).toContain(receipt.id);
  expect(globalThis.document.body.textContent).toContain("Submitted " + receipt.createdAt);
  expect(globalThis.document.body.textContent).toContain(label);
  await press("Close");
  expect(globalThis.document.body.textContent).not.toContain(receipt.id);
  expect(globalThis.document.body.textContent).not.toContain(label);
});

it("TC-HLP-004-A discards visible status and reference before another session loads", async () => {
  let finish;
  listSafetyReports.mockResolvedValueOnce({ items: [{ ...receipt, status: "escalated" }], nextCursor: null })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await showHelp();
  await press("My reports");
  expect(globalThis.document.body.textContent).toContain("Escalated");
  await showHelp("renewed");
  expect(globalThis.document.body.textContent).toContain("Loading reports");
  expect(globalThis.document.body.textContent).not.toContain("Escalated");
  expect(globalThis.document.body.textContent).not.toContain(receipt.id);
  await act(async () => finish({ items: [], nextCursor: null }));
  expect(globalThis.document.body.textContent).toContain("No reports yet.");
});

it("TC-HLP-004-A reloads the latest status for the same reference when My reports reopens", async () => {
  listSafetyReports.mockResolvedValueOnce({ items: [{ ...receipt, status: "escalated" }], nextCursor: null })
    .mockResolvedValueOnce({ items: [{ ...receipt, status: "closed" }], nextCursor: null });
  await showHelp();
  await press("My reports");
  expect(globalThis.document.body.textContent).toContain("Escalated");
  expect(globalThis.document.body.textContent).toContain(receipt.id);
  await press("Close");
  await press("My reports");
  expect(globalThis.document.body.textContent).not.toContain("Escalated");
  expect(globalThis.document.body.textContent).toContain("Closed");
  expect(globalThis.document.body.textContent).toContain(receipt.id);
  expect(listSafetyReports).toHaveBeenCalledTimes(2);
});

it("TC-HLP-004-A only shows the selected receipt page and recovers from a timeout or expired continuation", async () => {
  const item = { ...receipt, id: "first-case", details: "secret" };
  listSafetyReports.mockResolvedValueOnce({ items: [item], nextCursor: "cursor-a" })
    .mockRejectedValueOnce(new Error("raw timeout"))
    .mockResolvedValueOnce({ items: [{ ...item, id: "older-case" }], nextCursor: "cursor-b" })
    .mockRejectedValueOnce(Object.assign(new ApiRequestError("secret"), { status: 400 }))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  await showHelp();
  await press("My reports");
  expect(globalThis.document.body.textContent).toContain("first-case");
  expect(globalThis.document.body.textContent).not.toContain("secret");
  await press("Older reports");
  expect(globalThis.document.body.textContent).not.toMatch(/first-case|raw timeout/);
  await press("Retry");
  expect(globalThis.document.body.textContent).toContain("older-case");
  expect(globalThis.document.body.textContent).not.toContain("first-case");
  await press("Older reports");
  expect(globalThis.document.body.textContent).toContain("expired");
  expect(button("Retry")).toBeUndefined();
  await press("Latest reports");
  expect(globalThis.document.body.textContent).toContain("No reports yet.");
  expect(button("Older reports")).toBeUndefined();
  expect(listSafetyReports.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, "cursor-a", "cursor-a", "cursor-b", undefined]);
});

it("TC-HLP-004-A drops closed and stale receipts, aborts old requests and expires only the current session", async () => {
  let resolve, reject;
  listSafetyReports.mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }))
    .mockRejectedValueOnce(Object.assign(new Error("private"), { status: 401 }));
  await showHelp();
  await press("My reports");
  expect(globalThis.document.body.textContent).toContain("Loading reports");
  await press("Close");
  expect(listSafetyReports.mock.calls[0][2].aborted).toBe(true);
  await press("My reports");
  await act(async () => resolve({ items: [{ ...receipt, id: "stale-case", status: "closed" }], nextCursor: null }));
  expect(globalThis.document.body.textContent).not.toContain("stale-case");
  expect(globalThis.document.body.textContent).not.toContain("Closed");
  await showHelp("renewed");
  expect(listSafetyReports.mock.calls[1][2].aborted).toBe(true);
  expect(onSessionInvalid).toHaveBeenCalledOnce();
  await act(async () => reject(Object.assign(new Error("stale"), { status: 401 })));
  expect(onSessionInvalid).toHaveBeenCalledOnce();
});
