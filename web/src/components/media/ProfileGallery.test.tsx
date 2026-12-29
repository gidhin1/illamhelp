// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GrpcWebError } from "@illamhelp/media-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PublicProfilePage from "@/app/(mui)/profile/[userId]/page";
import ProfilePage from "@/app/(mui)/profile/page";
import ConnectionsPage from "@/app/(mui)/connections/page";
import { ApiRequestError, type PublicMediaAssetRecord } from "@/lib/api";

const viewer = "ih-viewer";
const target = "ih-member";
const other = "ih-other";
let route = target;
let token = "fixture";
const { profile, gallery, uploads, request, relationships } = vi.hoisted(() => ({
  profile: vi.fn(), gallery: vi.fn(), uploads: vi.fn(), request: vi.fn(), relationships: vi.fn()
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ userId: route }), useRouter: () => ({ push: vi.fn() })
}));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: token, user: { userId: "owner", publicUserId: viewer } })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(),
  listPublicApprovedMediaPage: gallery, listMyMediaPage: uploads, requestConnection: request,
  getProfileByUserId: profile, relationshipPage: relationships,
  getMyDashboard: async () => ({ profile: member(viewer), recentJobs: [] }),
  searchPeople: async () => ({ items: [{ ...member(target), action: "connect" }], nextCursor: null })
}));

function member(userId: string) {
  return { userId, displayName: userId, serviceCategories: [], contact: {}, visibility: {}, verified: true };
}

function photo(id: string, owner = target): PublicMediaAssetRecord {
  const createdAt = "2026-12-22T12:00:00Z";
  return {
    id, purpose: "profile", kind: "image", contentType: "image/jpeg", fileSizeBytes: 100, state: "approved",
    ownerUserId: owner, profileUserId: owner, jobId: null, downloadUrl: "/signed/" + id, downloadUrlExpiresAt: createdAt,
    createdAt, updatedAt: createdAt
  };
}

function delayed() {
  let finish!: (result: unknown) => void;
  let fail!: (error: Error) => void;
  const read = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  return { read, finish, fail };
}

const empty = { items: [], nextCursor: null };
const first = { items: [photo("first")], nextCursor: "second-page" };
const pending = { userAId: viewer, userBId: target, requestedByUserId: viewer, status: "pending" };
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const retry = "Retry loading media";
const send = "Send connection request";
const unavailable = "Connect with this member to see their approved photos and videos.";
const noPhotos = "No approved profile photos or videos are visible to you.";
const unconfirmed = "Couldn’t confirm this connection. Check your requests and connections in People.";

beforeEach(() => {
  route = target;
  token = "fixture";
  profile.mockImplementation(async id => member(id));
  gallery.mockResolvedValue(empty);
  uploads.mockResolvedValue(empty);
  relationships.mockResolvedValue(empty);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([
  { row: { ...pending, status: "accepted" }, label: "Connected", message: "You’re already connected." },
  { row: { ...pending, status: "declined" }, label: "Request closed", message: "This connection request is no longer pending." },
  { row: { ...pending, requestedByUserId: target }, label: "Request received", message: "This member has already invited you to connect." },
  { row: pending, label: "Request pending", message: "Your connection request is pending." }
])("TC-PPL-006-A reports $label on a public profile and in People, including replay", async ({ row, label, message }) => {
  route = target.toUpperCase();
  profile.mockResolvedValue(member(target));
  request.mockResolvedValue(row);
  const view = render(<PublicProfilePage />);
  const action = await screen.findByRole("button", { name: send });
  act(() => { action.click(); action.click(); });
  await screen.findByText(message);
  expect(button(label).hasAttribute("disabled")).toBe(true);
  expect(request).toHaveBeenCalledExactlyOnceWith({ targetUserId: target, viewerId: viewer }, token);
  expect(screen.queryByText("Connection request sent.")).toBeNull();
  view.unmount();
  render(<ConnectionsPage />);
  fireEvent.change(screen.getByLabelText("Find a person"), { target: { value: target } });
  click("Search people");
  fireEvent.click(await screen.findByRole("button", { name: "Send request" }));
  await screen.findByText(message);
  expect(request).toHaveBeenLastCalledWith({ targetUserId: target, viewerId: viewer }, token, "search");
});

it("TC-PPL-006-A keeps a failed, unrelated or unknown invitation recoverable without a success notice", async () => {
  request.mockResolvedValueOnce({ ...pending, userBId: other }).mockResolvedValueOnce({ ...pending, status: "blocked" })
    .mockRejectedValueOnce(new Error("private server response")).mockResolvedValueOnce(pending);
  render(<PublicProfilePage />);
  await screen.findByText(send);
  for (let index = 0; index < 3; index++) {
    click(send);
    await screen.findByText(unconfirmed);
    expect(button(send).hasAttribute("disabled")).toBe(false);
    expect(document.body.textContent).not.toMatch(/private server response|Connection request sent|Request pending/);
  }
  click(send);
  await screen.findByText("Your connection request is pending.");
  expect(screen.queryByText(unconfirmed)).toBeNull();
});

it.each(["success", "denial"])("TC-PPL-006-A ignores stale People %s after renewal and keeps the new request locked", async outcome => {
  const earlier = delayed();
  const current = delayed();
  request.mockReturnValueOnce(earlier.read).mockReturnValueOnce(current.read);
  const view = render(<ConnectionsPage />);
  fireEvent.change(screen.getByLabelText("Find a person"), { target: { value: target } });
  click("Search people");
  fireEvent.click(await screen.findByRole("button", { name: "Send request" }));
  token = "new-session";
  view.rerender(<ConnectionsPage />);
  click("Send request");
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => {
    if (outcome === "success") earlier.finish(pending);
    else earlier.fail(new ApiRequestError("Expired", 401));
  });
  expect(screen.queryByText("Your connection request is pending.")).toBeNull();
  expect(screen.queryByText("Sign in again to continue.")).toBeNull();
  expect(button("Send request").hasAttribute("disabled")).toBe(true);
  expect(relationships.mock.calls.at(-1)?.[1]).toBe(token);
  await act(async () => current.finish({ ...pending, requestedByUserId: target }));
  expect(screen.getByText("This member has already invited you to connect.")).toBeTruthy();
});

it("TC-SCR-030-A distinguishes slow, failed and empty galleries and retries without resetting the profile or invitation", async () => {
  const slow = delayed();
  gallery.mockReturnValueOnce(slow.read);
  request.mockResolvedValue({ ...pending, status: "accepted" });
  render(<PublicProfilePage />);
  await screen.findByText("Loading photos and videos…");
  expect(screen.queryByText(noPhotos)).toBeNull();
  click(send);
  await screen.findByText("You’re already connected.");
  await act(async () => slow.fail(new GrpcWebError(14)));
  expect(screen.getByText("Couldn’t load these photos and videos.")).toBeTruthy();
  expect(screen.queryByText(noPhotos)).toBeNull();
  expect(screen.queryByText("0 visible")).toBeNull();
  click(retry);
  await screen.findByText(noPhotos);
  expect(screen.getByText("0 visible")).toBeTruthy();
  expect(screen.getByText("You’re already connected.")).toBeTruthy();
  expect(profile).toHaveBeenCalledOnce();
  expect(gallery.mock.calls).toEqual([[target, token, undefined], [target, token, undefined]]);
});

it("TC-SCR-030-A loads once per tap burst, retains items on a temporary failure and retries the same cursor without duplicates", async () => {
  const slow = delayed();
  gallery.mockResolvedValueOnce({ ...first, items: [photo("first"), photo("first")] }).mockReturnValueOnce(slow.read)
    .mockResolvedValueOnce({ items: [photo("first"), photo("second"), photo("second")], nextCursor: null });
  render(<PublicProfilePage />);
  await screen.findByText("1 visible");
  const more = button("Load more media");
  act(() => { more.click(); more.click(); });
  expect(more.hasAttribute("disabled")).toBe(true);
  expect(gallery).toHaveBeenCalledTimes(2);
  await act(async () => slow.fail(new GrpcWebError(14)));
  expect(screen.getByText("Couldn’t load more photos and videos.")).toBeTruthy();
  expect(screen.getByText("1 visible")).toBeTruthy();
  click(retry);
  await screen.findByText("2 visible");
  expect(screen.getAllByTestId("discovered-profile-media-grid-item")).toHaveLength(2);
  expect(gallery.mock.calls.slice(1)).toEqual(Array(2).fill([target, token, "second-page"]));
  expect(screen.queryByText("Load more media")).toBeNull();
  expect(screen.queryByText(retry)).toBeNull();
});

it.each([5, 7, 15, 16])("TC-SCR-030-A drops the avatar, open viewer and cursor on gRPC status %i", async status => {
  const next = delayed();
  gallery.mockResolvedValueOnce(first).mockReturnValueOnce(next.read);
  render(<PublicProfilePage />);
  await screen.findByText("1 visible");
  click("Load more media");
  click("Open full size: profile photo");
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(async () => next.fail(new GrpcWebError(status)));
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("1 visible")).toBeNull();
  expect(screen.queryByText(noPhotos)).toBeNull();
  if (status === 7) expect(screen.getByText("Profile unavailable")).toBeTruthy();
  click(retry);
  await screen.findByText(noPhotos);
  expect(gallery).toHaveBeenLastCalledWith(target, token, undefined);
});

it("TC-SCR-030-A leaves a stranger’s profile actionable after a restricted first page", async () => {
  gallery.mockRejectedValueOnce(new GrpcWebError(7));
  request.mockResolvedValueOnce(pending);
  render(<PublicProfilePage />);
  await screen.findByText(unavailable);
  expect(screen.queryByText(noPhotos)).toBeNull();
  click(send);
  await screen.findByText("Your connection request is pending.");
});

it("TC-PPL-006-A TC-SCR-030-A requires a fresh gallery read after an already-connected response", async () => {
  gallery.mockRejectedValueOnce(new GrpcWebError(7)).mockResolvedValueOnce(first);
  request.mockResolvedValueOnce({ ...pending, status: "accepted" });
  render(<PublicProfilePage />);
  await screen.findByText(unavailable);
  click(send);
  await screen.findByText("You’re already connected.");
  expect(screen.queryByText(unavailable)).toBeNull();
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
  click(retry);
  await screen.findByText("1 visible");
  expect(screen.getByText("You’re already connected.")).toBeTruthy();
});

it.each([5, 7])("TC-PPL-009-A removes granted details and supersedes an invitation on gRPC denial %i", async status => {
  const stale = delayed();
  request.mockReturnValueOnce(stale.read);
  profile.mockResolvedValueOnce({ ...member(target), contact: { phone: "private marker" }, visibility: { phone: true } });
  gallery.mockResolvedValueOnce(first).mockRejectedValueOnce(new GrpcWebError(status));
  render(<PublicProfilePage />);
  await screen.findByText("1 visible");
  expect(screen.getByText("Phone: private marker")).toBeTruthy();
  click(send);
  click("Load more media");
  await screen.findByText("Profile unavailable");
  expect(document.body.textContent).not.toContain("private marker");
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
  click(retry);
  await screen.findByText(noPhotos);
  expect(profile).toHaveBeenCalledTimes(2);
  expect(gallery).toHaveBeenLastCalledWith(target, token, undefined);
  await act(async () => stale.finish({ ...pending, status: "accepted" }));
  expect(screen.queryByText("You’re already connected.")).toBeNull();
  expect(document.body.textContent).not.toContain("private marker");
});

it("TC-PPL-009-A clears granted details and supersedes media paging on an unavailable invitation target", async () => {
  const stale = delayed();
  profile.mockResolvedValueOnce({ ...member(target), contact: { phone: "private marker" }, visibility: { phone: true } });
  gallery.mockResolvedValueOnce(first).mockReturnValueOnce(stale.read);
  request.mockRejectedValueOnce(new ApiRequestError("Member unavailable", 404));
  render(<PublicProfilePage />);
  await screen.findByText("1 visible");
  click("Load more media");
  click(send);
  await screen.findByText("Profile unavailable");
  await act(async () => stale.finish({ items: [photo("late")], nextCursor: null }));
  expect(document.body.textContent).not.toContain("private marker");
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
  expect(screen.queryByText(send)).toBeNull();
});

it.each(["target", "token", "pagehide"])("TC-PPL-006-A TC-SCR-030-A ignores late media and invitations across a %s change and return", async change => {
  const latePage = delayed();
  const lateSend = delayed();
  gallery.mockResolvedValueOnce(first).mockReturnValueOnce(latePage.read);
  request.mockReturnValueOnce(lateSend.read);
  const view = render(<PublicProfilePage />);
  await screen.findByText("1 visible");
  click("Load more media");
  click(send);
  if (change === "pagehide") {
    act(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
    expect(document.querySelector('[src^="/signed/"]')).toBeNull();
    act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  } else {
    if (change === "target") route = other;
    else token = "changed";
    view.rerender(<PublicProfilePage />);
    await screen.findByText(noPhotos);
    route = target;
    token = "fixture";
    view.rerender(<PublicProfilePage />);
  }
  await screen.findByText(noPhotos);
  await act(async () => {
    latePage.finish(first);
    lateSend.finish(pending);
  });
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
  expect(screen.queryByText("Your connection request is pending.")).toBeNull();
  expect(button(send).hasAttribute("disabled")).toBe(false);
  expect(gallery).toHaveBeenCalledTimes(change === "pagehide" ? 3 : 4);
});

it("TC-SCR-030-A refuses wrong-owner, unapproved and mismatched-purpose media without exposing signed links", async () => {
  gallery.mockResolvedValueOnce(first).mockResolvedValueOnce({ items: [photo("private", other)], nextCursor: null })
    .mockResolvedValueOnce({ items: [{ ...photo("private"), state: "scanning" }], nextCursor: null })
    .mockResolvedValueOnce({ items: [{ ...photo("private"), purpose: "verification_document" }], nextCursor: null });
  render(<PublicProfilePage />);
  await screen.findByText("1 visible");
  for (const action of ["Load more media", retry, retry]) {
    click(action);
    await screen.findByText("Couldn’t load these photos and videos.");
    expect(document.querySelector('[src^="/signed/"]')).toBeNull();
    expect(screen.queryByText(noPhotos)).toBeNull();
  }
});

it("TC-SCR-029-A recovers the owner gallery and upload history independently", async () => {
  const item = { ...photo("upload", viewer), objectKey: "pending.jpg", state: "scanning" };
  uploads.mockRejectedValueOnce(new GrpcWebError(14)).mockResolvedValueOnce({ items: [item], nextCursor: "next" })
    .mockRejectedValueOnce(new GrpcWebError(14)).mockResolvedValueOnce({ items: [item], nextCursor: null });
  gallery.mockRejectedValueOnce(new GrpcWebError(14)).mockResolvedValueOnce({ items: [photo("owner", viewer)], nextCursor: null });
  render(<ProfilePage />);
  await screen.findByText("Couldn’t load these uploads.");
  expect(screen.queryByText("No media uploaded")).toBeNull();
  expect(screen.queryByText("0 approved")).toBeNull();
  expect(screen.queryByText("No picture yet")).toBeNull();
  click(retry);
  await screen.findByText("1 approved");
  expect(uploads).toHaveBeenCalledOnce();
  click("Retry loading uploads");
  await screen.findByText("pending.jpg");
  click("Load more media");
  await screen.findByText("Couldn’t load more uploads.");
  expect(screen.getByText("pending.jpg")).toBeTruthy();
  click("Retry loading uploads");
  await waitFor(() => expect(screen.queryByText("Loading uploads…")).toBeNull());
  expect(uploads.mock.calls.slice(2)).toEqual(Array(2).fill([token, "next"]));
  expect(screen.getAllByText("pending.jpg")).toHaveLength(1);
  expect(gallery).toHaveBeenCalledTimes(2);
});

it("TC-SCR-029-A validates the preview and removes the previous target’s media on denial or hiding", async () => {
  gallery.mockResolvedValueOnce(empty).mockResolvedValueOnce(first).mockRejectedValueOnce(new GrpcWebError(7))
    .mockResolvedValueOnce(first);
  render(<ProfilePage />);
  await screen.findByText("0 approved");
  fireEvent.click(screen.getByText("Preview a member’s approved media"));
  const input = screen.getByTestId("profile-public-owner-input");
  fireEvent.change(input, { target: { value: " " } });
  click("View approved media");
  expect(gallery).toHaveBeenCalledOnce();
  fireEvent.change(input, { target: { value: target } });
  click("View approved media");
  await screen.findByTestId("profile-public-media-grid");
  click("Show more approved photos and videos");
  await screen.findByText(unavailable);
  expect(screen.queryByTestId("profile-public-media-grid-empty")).toBeNull();
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
  click(retry);
  await screen.findByTestId("profile-public-media-grid");
  expect(gallery).toHaveBeenLastCalledWith(target, token, undefined);
  act(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
});

it("TC-SCR-024-A lets People retry a connection’s gallery and clears it on close", async () => {
  relationships.mockImplementation(async section => section === "accepted"
    ? { items: [{ ...pending, ...member(target), id: "row", status: "accepted", requestedAt: "2026-12-22" }], nextCursor: null }
    : empty);
  gallery.mockRejectedValueOnce(new GrpcWebError(14)).mockResolvedValueOnce(first);
  render(<ConnectionsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "View profile media" }));
  await screen.findByText(retry);
  expect(screen.queryByText("No approved profile media yet.")).toBeNull();
  click(retry);
  await screen.findByTestId("connection-profile-media-" + target);
  click("Hide profile media");
  expect(document.querySelector('[src^="/signed/"]')).toBeNull();
});
