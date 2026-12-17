// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SafetyActions } from "../src/SafetyActions";
import { MediaPreviewList } from "../src/MediaPreviewList";
import { blockMember, reportSafety } from "../src/api";

// Exercise the native component's state transitions. The host controls here are
// lightweight stand-ins, so device layout and screen readers still need device QA.
vi.mock("react-native", () => ({
  View: ({ children }) => h("div", null, children),
  Text: ({ children }) => h("span", null, children),
  Modal: ({ visible, children }) => visible ? children : null,
  ScrollView: ({ children }) => children,
  Image: () => null,
  Pressable: ({ children, disabled, onPress }) => h("button", { disabled, onClick: onPress }, children)
}));
vi.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label),
  Banner: ({ message }) => h("span", null, message),
  InputField: ({ value, editable, onChangeText }) => h("textarea", {
    value, disabled: !editable, onChange: event => onChangeText(event.target.value)
  })
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));
vi.mock("../src/api", () => ({
  ApiRequestError: class extends Error {},
  reportSafety: vi.fn(),
  blockMember: vi.fn()
}));

const onBlocked = vi.fn();
const onSessionInvalid = vi.fn();
const target = {
  accessToken: "actor", onSessionInvalid, subjectType: "member", subjectId: "member_42",
  label: "Report member", block: { userId: "member_42", name: "Test member", onBlocked }
};
let root;
const button = label => [...globalThis.document.querySelectorAll("button")].find(item => item.textContent === label);
const press = label => act(async () => button(label).click());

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
  const id = "673c446f-2d79-4d87-a939-c8c34a1ce102";
  reportSafety.mockRejectedValueOnce(new Error("private error")).mockResolvedValueOnce({ id });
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
  expect(globalThis.document.body.textContent).toContain(id);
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
  reportSafety.mockResolvedValueOnce({ id: "case-reference" });
  await press("Send report");
  expect(reportSafety).toHaveBeenCalledWith({
    subjectType: "media", subjectId: video.id, reason: "privacy", details: ""
  }, "actor");
  expect(blockMember).not.toHaveBeenCalled();
});
