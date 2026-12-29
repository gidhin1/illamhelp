// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GrpcWebError } from "@illamhelp/media-client";
import { videoTooLongRejection } from "../../packages/media-client/test/fixture";
import { ProfileScreen } from "../src/screens/ProfileScreen";
import { VerificationScreen } from "../src/screens/VerificationScreen";
import { JobsScreen } from "../src/screens/JobsScreen";
import { getDocumentAsync } from "expo-document-picker";
import { launchImageLibraryAsync } from "expo-image-picker";
import {
  completeMediaUpload, createMediaUploadTicket, getMyVerification, listMyMediaPage, listOwnJobMedia, listVerificationDocumentsPage,
  submitVerification
} from "../src/api";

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
vi.mock("react-native-paper", () => ({
  Checkbox: { Item: ({ label, status, disabled, onPress, testID }) =>
    h("button", { role: "checkbox", disabled, "aria-checked": status === "checked", onClick: onPress, "data-testid": testID }, label) },
  SegmentedButtons: () => null
}));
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
  formatDate: value => new Date(value).toLocaleDateString(),
  completeMediaUpload: vi.fn(), createMediaUploadTicket: vi.fn(),
  getMyProfile: async () => ({ userId: "owner" }), getMyVerification: vi.fn(), submitVerification: vi.fn(),
  listMyMediaPage: vi.fn(), listVerificationDocumentsPage: vi.fn(), listPublicApprovedMediaPage: async () => ({ items: [] }),
  listJobApplications: async () => ({ items: [], total: 0 }), listJobMediaPage: async () => ({ items: [] }),
  listOwnJobMedia: vi.fn(), getJob: async () => ({ id: "job", seekerUserId: "owner", status: "posted" })
}));

const photo = name => ({ name, uri: "file:///" + name, mimeType: "image/jpeg", size: 128 });
const ticket = mediaId => ({ mediaId, uploadUrl: "https://storage.test/" + mediaId, requiredHeaders: { "Content-Type": "image/jpeg" } });
const asset = (id, purpose = "profile") => ({
  id, purpose, jobId: purpose === "job" ? "job" : null, kind: "image", state: "scanning", objectKey: "owner/" + id,
  fileSizeBytes: 128, createdAt: "2026-12-18T00:00:00Z"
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
  listOwnJobMedia.mockResolvedValue([]);
  getMyVerification.mockResolvedValue(null);
  listVerificationDocumentsPage.mockResolvedValue({ items: [] });
  put.mockResolvedValue({ ok: true, headers: new Headers({ etag: '"stored"' }) });
  createMediaUploadTicket.mockResolvedValue(ticket("first"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ["profile", ProfileScreen, "profile-media-upload"],
  ["job", JobsScreen, "jobs-upload-media-job"]
])("TC-MOD-011-A shows the trim instruction without an appeal when reopening a %s video", async (purpose, screen, panel) => {
  const video = { ...asset("long.mp4", purpose), kind: "video" };
  const rejected = { ...video, ...videoTooLongRejection };
  if (purpose === "profile") {
    listMyMediaPage.mockResolvedValueOnce({ items: [video] }).mockResolvedValue({ items: [rejected] });
  } else {
    listOwnJobMedia.mockResolvedValueOnce([video]).mockResolvedValue([rejected]);
  }
  await show(screen);
  expect(control(panel + "-pending")).toBeTruthy();
  await act(async () => root.render(null));

  await show(screen);
  const history = control(panel + "-rejected");
  expect(history.textContent).toContain(rejected.rejectionMessage);
  expect(history.textContent).not.toMatch(/technical_|long\.mp4|Request review/);
  expect(control(panel + "-pending")).toBeNull();
});

it("TC-APP-008-A renews an approval with a new Government ID without reusing previous files", async () => {
  const prior = { status: "approved", bookingEligible: false, createdAt: "2026-11-01T00:00:00Z",
    documentType: "utility_bill", documentMediaIds: ["previous"] };
  getMyVerification.mockResolvedValue(prior);
  const file = asset("previous", "verification_document");
  listVerificationDocumentsPage.mockResolvedValue({ items: [file, { ...file, id: "unrelated" }] });
  completeMediaUpload.mockResolvedValue({ ...file, id: "first" });
  submitVerification.mockResolvedValue({ ...prior, status: "pending", documentType: "government_id", documentMediaIds: ["first"] });
  await show(VerificationScreen);
  expect(globalThis.document.body.textContent).toContain("upload a new Government ID");
  expect(control("verification-submit").disabled).toBe(true);
  await press("verification-document-upload-pick");
  await press("verification-document-upload-upload");
  expect(control("verification-document-1").getAttribute("aria-checked")).toBe("false");
  expect(control("verification-submit").disabled).toBe(true);
  await press("verification-document-1");
  expect(control("verification-document-count").textContent).toBe("1 document selected · 128 bytes");
  expect(control("verification-submit").disabled).toBe(true);
  await press("verification-confirm");
  await press("verification-submit");
  expect(submitVerification).toHaveBeenCalledWith({ documentType: "government_id", documentMediaIds: ["first"] }, "access");
  expect(globalThis.document.body.textContent).toContain("Pending review");
  expect(control("verification-submit")).toBeNull();
});

it("TC-VER-010-A pages through older files, deselects recent uploads and sends only a confirmed set", async () => {
  const items = Array.from({ length: 50 }, (_, i) => asset("private-" + i, "verification_document"));
  const older = { ...items[0], id: "earlier.jpg", createdAt: "2026-11-18T00:00:00Z" };
  listVerificationDocumentsPage.mockResolvedValueOnce({ items, nextCursor: "older" })
    .mockRejectedValueOnce(new GrpcWebError(14))
    .mockResolvedValueOnce({ items: [items[49], older], nextCursor: null });
  submitVerification.mockResolvedValue({ status: "pending", bookingEligible: false, createdAt: items[0].createdAt,
    documentType: "government_id", documentMediaIds: [older.id] });
  await show(VerificationScreen);
  expect(control("verification-document-count").textContent).toBe("0 documents selected · 0 bytes");
  await press("verification-document-1");
  await press("verification-confirm");
  await press("verification-load-more");
  expect(control("verification-page-error").textContent).toContain("Try again");
  expect(control("verification-submit").disabled).toBe(true);
  await press("verification-load-more");
  expect(listVerificationDocumentsPage).toHaveBeenLastCalledWith("access", "older");
  expect(control("verification-document-52")).toBeNull();
  expect(control("verification-document-51").getAttribute("aria-checked")).toBe("false");
  expect(globalThis.document.body.textContent).not.toMatch(/private-0|earlier\.jpg/);
  await press("verification-document-51");
  await press("verification-selected-only");
  expect(control("verification-document-2")).toBeNull();
  expect(control("verification-document-count").textContent).toBe("2 documents selected · 256 bytes");
  await press("verification-confirm");
  await press("verification-document-1");
  expect(control("verification-submit").disabled).toBe(true);
  expect(control("verification-document-count").textContent).toBe("1 document selected · 128 bytes");
  await press("verification-confirm");
  await press("verification-submit");
  expect(submitVerification).toHaveBeenCalledExactlyOnceWith({
    documentType: "government_id", documentMediaIds: [older.id]
  }, "access");
  expect(globalThis.document.body.textContent).toContain("Pending review");
});

it("TC-VER-010-A clears choices on stale cursors and ignores an older account’s delayed page", async () => {
  const file = asset("abandoned", "verification_document");
  listVerificationDocumentsPage.mockResolvedValue({ items: [file], nextCursor: "again" });
  await show(VerificationScreen);
  await press("verification-document-1");
  await press("verification-confirm");
  await press("verification-load-more");
  expect(control("verification-load-error").textContent).toContain("Refresh verification");
  expect(control("verification-submit")).toBeNull();
  await press("verification-refresh");
  expect(control("verification-document-1").getAttribute("aria-checked")).toBe("false");
  let resolvePage;
  listVerificationDocumentsPage.mockReturnValueOnce(new Promise(resolve => { resolvePage = resolve; }))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  await press("verification-document-1");
  await press("verification-load-more");
  await show(VerificationScreen, "new-token", "other");
  await act(async () => resolvePage({ items: [{ ...file, id: "late" }], nextCursor: null }));
  expect(control("verification-document-1")).toBeNull();
  expect(control("verification-confirm")).toBeNull();
  expect(control("verification-submit").disabled).toBe(true);
});

it("TC-VER-010-A blocks excess bytes and recovers from evidence rejected during submission", async () => {
  const file = asset("one", "verification_document");
  listVerificationDocumentsPage.mockResolvedValue({ items: [file,
    { ...file, id: "two", kind: "video", fileSizeBytes: 100 * 1024 * 1024 }], nextCursor: null });
  submitVerification.mockRejectedValueOnce(Object.assign(new Error(), { status: 400, code: "INVALID_DOCUMENT_SELECTION" }));
  await show(VerificationScreen);
  await press("verification-document-1");
  await press("verification-document-2");
  expect(control("verification-confirm")).toBeNull();
  expect(control("verification-limit-error").textContent).toContain("100 MiB");
  expect(control("verification-submit").disabled).toBe(true);
  await press("verification-document-1");
  await press("verification-confirm");
  await press("verification-submit");
  expect(control("verification-load-error").textContent).toContain("Refresh verification");
  expect(control("verification-submit")).toBeNull();
  await press("verification-refresh");
  expect(control("verification-confirm")).toBeNull();
  expect(control("verification-submit").disabled).toBe(true);
});

it("TC-MOD-011-A shows private video feedback on reopen and clears it after replacement", async () => {
  const video = { ...asset("private.mp4", "verification_document"), kind: "video", ...videoTooLongRejection };
  listVerificationDocumentsPage.mockResolvedValue({ items: [video] });
  await show(VerificationScreen);
  expect(control("verification-document-upload-error")?.textContent).toBe(video.rejectionMessage);
  expect(globalThis.document.body.textContent).not.toMatch(/private\.mp4|technical_|Request review/);
  expect(control("verification-submit").disabled).toBe(true);
  const replacement = { ...asset("short.mp4", "verification_document"), kind: "video" };
  listVerificationDocumentsPage.mockResolvedValue({ items: [replacement, video] });
  await press("verification-refresh");
  expect(control("verification-document-upload-error")).toBeNull();
  expect(control("verification-submit").disabled).toBe(true);
  await press("verification-document-1");
  await press("verification-confirm");
  expect(control("verification-submit").disabled).toBe(false);
});

it.each(["pending", "under_review"])("TC-MOD-011-A limits %s status feedback to attached private videos", async status => {
  const video = { ...asset("private.mp4", "verification_document"), kind: "video", ...videoTooLongRejection };
  const other = { ...video, id: "unrelated", rejectionMessage: "Unrelated file" };
  getMyVerification.mockResolvedValue({ status, bookingEligible: false, createdAt: video.createdAt, documentType: "government_id", documentMediaIds: [video.id] });
  listVerificationDocumentsPage.mockResolvedValueOnce({ items: [other], nextCursor: "next" })
    .mockResolvedValue({ items: [video], nextCursor: null });
  await show(VerificationScreen);
  expect(listVerificationDocumentsPage).toHaveBeenCalledWith("access", "next");
  expect(globalThis.document.body.textContent).toContain(video.rejectionMessage);
  expect(globalThis.document.body.textContent).toContain("You can upload a replacement when your request shows “Needs changes”.");
  expect(globalThis.document.body.textContent).not.toMatch(/Unrelated file|private\.mp4|technical_|Request review/);
  expect(control("verification-submit")).toBeNull();
  expect(control("verification-document-upload-pick")).toBeNull();
});

it("TC-MOD-011-A avoids a success message when verification confirmation returns a rejected video", async () => {
  getDocumentAsync.mockResolvedValueOnce({ canceled: false, assets: [{ ...photo("long.mp4"), mimeType: "video/mp4" }] });
  completeMediaUpload.mockResolvedValueOnce({ ...asset("first", "verification_document"), kind: "video", ...videoTooLongRejection });
  await show(VerificationScreen);
  await press("verification-document-upload-pick");
  await press("verification-document-upload-upload");
  expect(control("verification-document-upload-error")?.textContent).toBe(videoTooLongRejection.rejectionMessage);
  expect(control("verification-document-upload-success")).toBeNull();
  await press("verification-document-upload-pick");
  expect(control("verification-document-upload-error")).toBeNull();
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
  if (purpose === "verification_document") {
    expect(control("verification-submit").disabled).toBe(true);
    await press("verification-document-1");
    await press("verification-confirm");
    expect(control("verification-submit").disabled).toBe(false);
  }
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
