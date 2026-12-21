// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GrpcWebError } from "@illamhelp/media-client";
import { ProfileScreen } from "../src/screens/ProfileScreen";
import { VerificationScreen } from "../src/screens/VerificationScreen";
import { JobsScreen } from "../src/screens/JobsScreen";
import { getDocumentAsync } from "expo-document-picker";
import { launchImageLibraryAsync } from "expo-image-picker";
import { completeMediaUpload, createMediaUploadTicket, listMyMediaPage, listVerificationDocumentsPage } from "../src/api";

// Mount the screens, selection panel, upload lifecycle and error translator.
// Only replace device controls, file access and network boundaries.
vi.mock("react-native", () => ({
  View: ({ children, testID }) => h("div", { "data-testid": testID }, children),
  Text: ({ children, testID }) => h("span", { "data-testid": testID }, children),
  Image: () => null, ScrollView: ({ children }) => children, Pressable: ({ children }) => children,
  StyleSheet: { create: styles => styles }, Platform: { OS: "android" },
  AppState: { addEventListener: () => ({ remove() {} }) },
  FlatList: ({ ListFooterComponent }) => ListFooterComponent
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: ({ children }) => children }));
vi.mock("react-native-paper", () => ({ Checkbox: { Item: () => null }, SegmentedButtons: () => null }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-image-picker", () => ({ MediaTypeOptions: { Images: "images" }, launchImageLibraryAsync: vi.fn() }));
vi.mock("../src/media-checksum", () => ({ mediaChecksum: async uri => "digest-" + uri }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress, testID }) => h("button", { disabled, onClick: onPress, "data-testid": testID }, label),
  Banner: ({ message, testID }) => h("span", { "data-testid": testID }, message),
  StatusLabel: ({ label }) => h("span", null, label),
  SectionCard: ({ children }) => children, CardSurface: ({ children }) => children, InputField: () => null
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}), useAppTheme: () => ({ colors: {} }) }));
vi.mock("../src/screens/ProfileEditor", () => ({ ProfileEditor: () => null }));
vi.mock("../src/MediaPreviewList", () => ({
  MediaPreviewList: ({ items, testID }) => h("div", { "data-testid": testID }, items.map(file => file.id))
}));
vi.mock("../src/SafetyActions", () => ({ SafetyActions: () => null }));
vi.mock("../src/api", () => ({
  completeMediaUpload: vi.fn(), createMediaUploadTicket: vi.fn(),
  getMyProfile: async () => ({ userId: "owner" }), getMyVerification: async () => null,
  listMyMediaPage: vi.fn(), listVerificationDocumentsPage: vi.fn(), listPublicApprovedMediaPage: async () => ({ items: [] }),
  listJobApplications: async () => ({ items: [], total: 0 }), listJobMediaPage: async () => ({ items: [] }),
  listOwnJobMedia: async () => [], getJob: async () => ({ id: "job", seekerUserId: "owner", status: "posted" })
}));

const photo = name => ({ name, uri: "file:///" + name, mimeType: "image/jpeg", size: 128 });
const ticket = mediaId => ({ mediaId, uploadUrl: "https://storage.test/" + mediaId, requiredHeaders: { "Content-Type": "image/jpeg" } });
const asset = (id, purpose = "profile") => ({
  id, purpose, jobId: purpose === "job" ? "job" : null, kind: "image", state: "scanning", objectKey: "owner/" + id,
  createdAt: "2026-12-18T00:00:00Z"
});
const control = id => globalThis.document.querySelector('[data-testid="' + id + '"]');
const press = id => act(async () => control(id).click());
const put = vi.fn();
const invalid = vi.fn();
let root;
const show = (Screen, token = "access", actor = "owner") => act(async () => root.render(h(Screen, {
  key: actor, accessToken: token, user: { userId: actor, publicUserId: actor }, onSessionInvalid: invalid,
  focusedJobId: "job", onOpenJob: vi.fn(), onBack: vi.fn()
})));
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", put);
  root = createRoot(globalThis.document.body);
  getDocumentAsync.mockResolvedValue({ canceled: false, assets: [photo("one.jpg")] });
  launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [{ ...photo("avatar.jpg"), fileName: "avatar.jpg", fileSize: 128 }] });
  listMyMediaPage.mockResolvedValue({ items: [] });
  listVerificationDocumentsPage.mockResolvedValue({ items: [] });
  put.mockResolvedValue({ ok: true, headers: new Headers({ etag: '"stored"' }) });
  createMediaUploadTicket.mockResolvedValue(ticket("first"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("TC-REL-011-B keeps confirmed profile photos and retries only the unfinished batch after a quota refusal", async () => {
  let refuse;
  getDocumentAsync.mockResolvedValue({ canceled: false, assets: [photo("one.jpg"), photo("two.jpg"), photo("three.jpg")] });
  createMediaUploadTicket.mockResolvedValueOnce(ticket("first"))
    .mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }))
    .mockResolvedValueOnce(ticket("second")).mockResolvedValueOnce(ticket("third"));
  completeMediaUpload.mockImplementation(async id => asset(id));
  let finishLoad;
  listMyMediaPage.mockReturnValueOnce(new Promise(resolve => { finishLoad = resolve; }));
  await show(ProfileScreen);
  await press("profile-media-upload-pick");
  const upload = control("profile-media-upload-upload");
  await act(async () => { upload.click(); upload.click(); });
  expect(upload.disabled).toBe(true);
  expect(control("profile-media-upload-pending").textContent).toContain("first");
  expect(control("profile-media-upload-selected").textContent).not.toContain("one.jpg");
  expect(control("profile-media-upload-selected").textContent).toContain("two.jpg");
  await act(async () => finishLoad({ items: [asset("existing"), { ...asset("expired"), state: "uploaded" }] }));
  expect(control("profile-media-upload-pending").textContent).toContain("first");
  expect(control("profile-media-upload-pending").textContent).not.toContain("expired");
  await act(async () => refuse(new GrpcWebError(8)));
  expect(control("profile-media-upload-error").textContent).toContain("Too many requests");
  expect(control("profile-media-upload-success").textContent).toContain("1 profile file uploaded");
  expect(upload.disabled).toBe(false);
  expect(invalid).not.toHaveBeenCalled();
  await press("profile-media-upload-upload");
  expect(control("profile-media-upload-selected")).toBeNull();
  expect(control("profile-media-upload-error")).toBeNull();
  expect(control("profile-media-upload-success").textContent).toContain("2 profile files uploaded");
  expect(createMediaUploadTicket.mock.calls.map(([file]) => file.originalFileName)).toEqual(["one.jpg", "two.jpg", "two.jpg", "three.jpg"]);
  expect(put.mock.calls.map(([, init]) => init.body.name)).toEqual(["one.jpg", "two.jpg", "three.jpg"]);
  expect(completeMediaUpload.mock.calls.map(([id]) => id)).toEqual(["first", "second", "third"]);
  for (const id of ["existing", "first", "second", "third"]) {
    expect(control("profile-media-upload-pending").textContent).toContain(id);
  }
  expect(control("profile-own-approved-media").textContent).toBe("");
});

it.each([
  ["profile", ProfileScreen, "profile-media-upload"],
  ["profile", ProfileScreen, "profile-picture"],
  ["job", JobsScreen, "jobs-upload-media-job"],
  ["verification_document", VerificationScreen, "verification-document-upload"]
])("TC-INT-011-R02 retries only completion for %s in %s (%s) after a throttled confirmation", async (purpose, screen, panel) => {
  completeMediaUpload.mockRejectedValueOnce(new GrpcWebError(8)).mockResolvedValueOnce(asset("first", purpose));
  await show(screen);
  await press(panel + "-pick");
  await press(panel + "-upload");
  expect(control(panel + "-error").textContent).toContain("Too many requests");
  expect(invalid).not.toHaveBeenCalled();
  await show(screen, "renewed");
  await press(panel + "-upload");
  expect(createMediaUploadTicket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ purpose }), "access");
  expect(put).toHaveBeenCalledOnce();
  expect(completeMediaUpload.mock.calls).toEqual([
    ["first", { etag: "stored" }, "access"], ["first", { etag: "stored" }, "renewed"]
  ]);
  expect(control(panel + "-error")).toBeNull();
  expect(control(panel + "-success").textContent).toContain("uploaded");
  if (purpose === "verification_document") expect(control("verification-submit").disabled).toBe(false);
});

it("TC-INT-011-R02 checks the private owner list after losing a profile acknowledgement", async () => {
  await show(ProfileScreen);
  completeMediaUpload.mockRejectedValueOnce(new Error("Lost response"));
  listMyMediaPage.mockResolvedValueOnce({ items: [asset("first")] });
  await press("profile-media-upload-pick");
  await press("profile-media-upload-upload");
  expect(control("profile-media-upload-pending").textContent).toContain("first");
  expect(control("profile-media-upload-selected")).toBeNull();
  expect(control("profile-own-approved-media").textContent).toBe("");
  expect(listMyMediaPage).toHaveBeenCalledTimes(2);
  expect(completeMediaUpload).toHaveBeenCalledOnce();
});

it("TC-INT-011-R02 ignores another file after an uncertain private document completion", async () => {
  await show(VerificationScreen);
  completeMediaUpload.mockRejectedValueOnce(new GrpcWebError(14));
  listVerificationDocumentsPage.mockResolvedValueOnce({ items: [asset("different", "verification_document")] });
  await press("verification-document-upload-pick");
  await press("verification-document-upload-upload");
  expect(control("verification-load-error").textContent).toContain("Refresh verification");
  expect(listMyMediaPage).not.toHaveBeenCalled();
  expect(listVerificationDocumentsPage).toHaveBeenCalledTimes(2);
  expect(completeMediaUpload).toHaveBeenCalledOnce();
});

it("TC-INT-011-R02 discards a pending completion when the same file is removed and reselected", async () => {
  completeMediaUpload.mockRejectedValueOnce(new GrpcWebError(8)).mockResolvedValueOnce(asset("second"));
  createMediaUploadTicket.mockResolvedValueOnce(ticket("first")).mockResolvedValueOnce(ticket("second"));
  await show(ProfileScreen);
  await press("profile-media-upload-pick");
  await press("profile-media-upload-upload");
  await press("profile-media-upload-remove-0");
  await press("profile-media-upload-pick");
  await press("profile-media-upload-upload");
  expect(put).toHaveBeenCalledTimes(2);
  expect(completeMediaUpload.mock.calls.map(([id]) => id)).toEqual(["first", "second"]);
});

it("TC-INT-011-R02 retries the same completion when the owner page still shows an unconfirmed reservation", async () => {
  await show(ProfileScreen);
  completeMediaUpload.mockRejectedValueOnce(new GrpcWebError(14)).mockResolvedValueOnce(asset("first"));
  listMyMediaPage.mockResolvedValueOnce({ items: [{ ...asset("first"), state: "uploaded" }] });
  await press("profile-media-upload-pick");
  await press("profile-media-upload-upload");
  expect(control("profile-media-upload-pending")).toBeNull();
  expect(control("profile-media-upload-selected").textContent).toContain("one.jpg");
  await press("profile-media-upload-upload");
  expect(completeMediaUpload.mock.calls[1]).toEqual(completeMediaUpload.mock.calls[0]);
  expect(createMediaUploadTicket).toHaveBeenCalledOnce();
  expect(put).toHaveBeenCalledOnce();
  expect(control("profile-media-upload-pending").textContent).toContain("first");
});

it("TC-SES-005-B stops the old batch after a member switch during confirmation", async () => {
  let finish;
  getDocumentAsync.mockResolvedValueOnce({ canceled: false, assets: [photo("one.jpg"), photo("two.jpg")] });
  completeMediaUpload.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await show(ProfileScreen);
  await press("profile-media-upload-pick");
  await press("profile-media-upload-upload");
  await show(ProfileScreen, "replacement", "next-owner");
  await act(async () => finish(asset("first")));
  expect(createMediaUploadTicket).toHaveBeenCalledOnce();
  expect(put).toHaveBeenCalledOnce();
  expect(control("profile-media-upload-pending")).toBeNull();
  expect(control("profile-media-upload-selected")).toBeNull();
  expect(invalid).not.toHaveBeenCalled();
});
