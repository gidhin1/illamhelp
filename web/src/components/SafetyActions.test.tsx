// @vitest-environment jsdom
import type { ReactNode } from "react";
import { memberCommands } from "@illamhelp/shared-types";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ConnectionsPage from "@/app/(mui)/connections/page";
import PublicProfilePage from "@/app/(mui)/profile/[userId]/page";
import ProfilePage from "@/app/(mui)/profile/page";
import JobDetailPage from "@/app/(mui)/jobs/[id]/page";
import { CONFIRMED_LOGIN_HEADER, hostedSession, WEB_SESSION_MARKER } from "@/lib/member-session";
import type { PublicMediaAssetRecord } from "@/lib/api";
import { MediaPreviewGrid } from "./media/MediaPreviewGrid";
import { SafetyActions } from "./SafetyActions";

const hostedHandle = hostedSession("a".repeat(43));

const marker = "a".repeat(43);
const receipt = { id: "f9db124d-46d0-47ea-8edb-e734cb3ce982", createdAt: "2026-12-17T18:00:00Z", status: "received" };
const member = { userId: "IH-12345", displayName: "Anita", serviceCategories: ["Gardening"], action: "connect" };
const viewer = { publicUserId: "IH-22222" };
const photo: PublicMediaAssetRecord = {
  id: "photo-id", kind: "image", purpose: "profile", ownerUserId: member.userId, profileUserId: member.userId,
  jobId: null, contentType: "image/jpeg", fileSizeBytes: 53, state: "approved", createdAt: receipt.createdAt,
  updatedAt: receipt.createdAt, downloadUrl: "/private-url", downloadUrlExpiresAt: receipt.createdAt
};
const profileMedia = vi.hoisted(() => vi.fn(async () => ({ items: [] as PublicMediaAssetRecord[], nextCursor: null })));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }), useParams: () => ({ userId: member.userId, id: "job-id" })
}));
vi.mock("@/lib/api", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  listPublicApprovedMediaPage: profileMedia,
  listMyMediaPage: async () => ({ items: [], nextCursor: null }),
  listOwnJobMedia: async () => [],
  listJobMediaPage: async () => ({ items: [], nextCursor: null })
}));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: hostedHandle, hostedLogin: marker, user: viewer })
}));

beforeEach(() => { document.cookie = WEB_SESSION_MARKER + "=" + marker; });
afterEach(() => {
  cleanup();
  document.cookie = WEB_SESSION_MARKER + "=; max-age=0";
  memberCommands.clear();
  profileMedia.mockReset();
  vi.unstubAllGlobals();
});

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const chooseReason = () => fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "fraud" } });

it.each(["members", "workers"])("TC-PPL-010-A blocks a stranger in %s without sending a request or report", async mode => {
  let blocked = false;
  const send = vi.fn(async (url: string, options: RequestInit) => {
    if (url === "/api/member/people/block" && options.method === "POST") {
      blocked = true;
      return Response.json({ status: "blocked" });
    }
    const matches = url.startsWith("/api/member/people/" + mode + "?") && !blocked;
    return Response.json({ items: matches ? [member] : [], nextCursor: null });
  });
  vi.stubGlobal("fetch", send);
  render(<ConnectionsPage />);
  if (mode === "workers") click("Worker directory");
  fireEvent.change(screen.getByLabelText(mode === "members" ? "Find a person" : "Service offered"),
    { target: { value: mode === "members" ? member.userId : "Gardening" } });
  click(mode === "members" ? "Search people" : "Find workers");
  fireEvent.click(await screen.findByRole("button", { name: "Report or block Anita" }));
  click("Block Anita");
  click("Go back");
  expect(blocked).toBe(false);
  click("Block Anita");
  click("Block member");
  await screen.findByText("Person blocked.");
  await waitFor(() => expect(screen.queryByText("Anita")).toBeNull());
  const writes = send.mock.calls.filter(([, options]) => options.method === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0][0]).toBe("/api/member/people/block");
  expect(JSON.parse(String(writes[0][1].body))).toEqual({ targetUserId: member.userId });
  expect(new Headers(writes[0][1].headers).get(CONFIRMED_LOGIN_HEADER)).toBe(marker);
});

it("TC-PPL-010-A clears a profile and its shared details immediately after blocking", async () => {
  const send = vi.fn(async (url: string) => {
    if (url === "/api/member/people/block") return Response.json({ status: "blocked" });
    return Response.json({ ...member, contact: { fullAddress: "Private flat" }, visibility: { fullAddress: true } });
  });
  vi.stubGlobal("fetch", send);
  render(<PublicProfilePage />);
  await screen.findByText("Address: Private flat");
  click("Report or block Anita");
  click("Block Anita");
  click("Block member");
  await screen.findByText(/Person blocked/);
  expect(screen.queryByText(/Private flat/)).toBeNull();
  expect(screen.queryByText("Send connection request")).toBeNull();
  expect(send).toHaveBeenCalledTimes(2);
});

it("TC-SUP-002-A never attributes a late gallery result to a different member", async () => {
  const send = vi.fn(async (url: string) => {
    if (url.endsWith("/dashboard")) return Response.json({ recentJobs: [], profile: { ...member, userId: "IH-22222" } });
    return Response.json(null);
  });
  vi.stubGlobal("fetch", send);
  render(<ProfilePage />);
  await screen.findByText("Anita");
  await waitFor(() => expect(profileMedia).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByText("Preview a member’s approved media"));
  const input = screen.getByTestId("profile-public-owner-input");
  let finish!: () => void;
  profileMedia.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ items: [photo], nextCursor: null });
  }));
  fireEvent.change(input, { target: { value: member.userId } });
  click("View approved media");
  await waitFor(() => expect(profileMedia).toHaveBeenCalledTimes(2));
  fireEvent.change(input, { target: { value: "another" } });
  await act(async () => finish());
  expect(screen.queryByRole("button", { name: /Report or block/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Report photo" })).toBeNull();
  expect(screen.getByTestId("profile-public-load-button").hasAttribute("disabled")).toBe(false);
  profileMedia.mockResolvedValueOnce({ items: [photo], nextCursor: null });
  fireEvent.change(input, { target: { value: member.userId } });
  click("View approved media");
  await screen.findByRole("button", { name: "Report photo" });
  expect(screen.getByRole("button", { name: "Report or block ih-12345" })).toBeTruthy();
});

it.each(["posted", "accepted"])("TC-PPL-010-A rechecks the %s job after blocking its owner", async status => {
  let blocked = false;
  const assigned = status === "accepted";
  const send = vi.fn(async (url: string) => {
    if (url === "/api/member/people/block") {
      blocked = true;
      return Response.json({ status: "blocked" });
    }
    if (url.includes("/profiles/")) return blocked ? Response.json({}, { status: 404 }) : Response.json(member);
    if (url.endsWith("/applications")) return Response.json({ items: [], nextCursor: null, total: 0 });
    if (blocked && !assigned) return Response.json({}, { status: 404 });
    return Response.json({ status, id: "job-id", title: "Prune shrubs", category: "Gardening", visibility: "public",
      seekerUserId: member.userId, assignedProviderUserId: assigned ? "IH-22222" : null,
      createdAt: receipt.createdAt, updatedAt: receipt.createdAt });
  });
  vi.stubGlobal("fetch", send);
  render(<JobDetailPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Report or block Anita" }));
  click("Block Anita");
  click("Block member");
  await screen.findByText(/Person blocked/);
  if (assigned) await screen.findByRole("button", { name: "Start job" });
  else {
    await screen.findByText("Job unavailable");
    expect(screen.queryByText("Prune shrubs")).toBeNull();
    expect(screen.queryByText("Report job")).toBeNull();
  }
  expect(send.mock.calls.filter(([url]) => url.endsWith("/jobs/job-id"))).toHaveLength(2);
});

it("TC-SUP-002-A distinguishes reporting an application from reporting the applicant", async () => {
  const send = vi.fn(async (url: string) => {
    if (url.endsWith("/safety/reports")) return Response.json(receipt, { status: 201 });
    if (url.includes("/profiles/")) return Response.json({ ...member, visibility: {}, contact: {} });
    if (url.endsWith("/applications")) return Response.json({ items: [{ id: "application-id", providerUserId: member.userId,
      message: "Application text", status: "applied", createdAt: receipt.createdAt }], nextCursor: null, total: 1 });
    return Response.json({ status: "posted", id: "job-id", title: "Prune shrubs", category: "Gardening",
      visibility: "public", seekerUserId: "IH-22222", createdAt: receipt.createdAt, updatedAt: receipt.createdAt });
  });
  vi.stubGlobal("fetch", send);
  render(<JobDetailPage />);
  const row = await screen.findByRole("article", { name: member.userId });
  expect(screen.queryByRole("button", { name: "Report job" })).toBeNull();
  fireEvent.click(within(row).getByRole("button", { name: "Report or block " + member.userId }));
  expect(screen.getByRole("dialog", { name: "Report application" })).toBeTruthy();
  click("Cancel");
  fireEvent.click(within(row).getByRole("button", { name: "View profile" }));
  fireEvent.click(await screen.findByRole("button", { name: "Report or block Anita" }));
  expect(screen.getByRole("dialog", { name: "Report Anita" })).toBeTruthy();
  click("Cancel");
  click("Back to applicants");
});

it("TC-SUP-002-A keeps the same report key on an uncertain receipt and offers a separate block", async () => {
  const send = vi.fn().mockResolvedValueOnce(Response.json({ status: "received" }))
    .mockResolvedValueOnce(Response.json({ ...receipt, reporterId: "hidden" }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...receipt, status: "escalated" }, { status: 201 }));
  vi.stubGlobal("fetch", send);
  render(<SafetyActions subjectType="member" subjectId={member.userId} label="Anita"
    member={{ handle: member.userId, name: "Anita", onBlocked: vi.fn() }} />);
  click("Report or block Anita");
  click("Send report");
  expect(send).not.toHaveBeenCalled();
  chooseReason();
  fireEvent.change(screen.getByLabelText("Details (optional)"), { target: { value: "  Asked for a deposit.  " } });
  click("Send report");
  await screen.findByText(/couldn’t confirm this report/);
  expect((screen.getByLabelText("Details (optional)") as HTMLTextAreaElement).disabled).toBe(true);
  click("Retry report");
  await screen.findByText(/couldn’t confirm this report/);
  expect(screen.queryByText(receipt.id)).toBeNull();
  expect(screen.queryByText(/hidden/)).toBeNull();
  click("Retry report");
  await screen.findByText(receipt.id);
  expect(screen.getByRole("heading", { name: "Escalated" })).toBeTruthy();
  expect(screen.queryByText(/hidden|deposit/)).toBeNull();
  expect(send).toHaveBeenCalledTimes(3);
  const key = new Headers(send.mock.calls[0][1].headers).get("Idempotency-Key");
  expect(key).toMatch(/^\d{10}\.[a-f0-9-]{36}$/);
  for (const [url, options] of send.mock.calls) {
    expect(url).toBe("/api/member/safety/reports");
    expect(JSON.parse(options.body)).toEqual({ subjectType: "member", subjectId: member.userId,
      reason: "fraud", details: "Asked for a deposit." });
    expect(new Headers(options.headers).get("Idempotency-Key")).toBe(key);
  }
  click("Block Anita");
  expect(screen.getByText(receipt.id)).toBeTruthy();
  click("Go back");
  click("Done");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(send).toHaveBeenCalledTimes(3);
});

it("TC-SUP-002-A reports the active video by ID only and keeps owner uploads separate", async () => {
  const items = [photo, { ...photo, id: "clip-id", kind: "video" as const, contentType: "video/mp4" }];
  const send = vi.fn().mockResolvedValue(Response.json(receipt, { status: 201 }));
  vi.stubGlobal("fetch", send);
  const { rerender } = render(<MediaPreviewGrid items={items} />);
  expect(screen.queryByRole("button", { name: /Report/ })).toBeNull();
  rerender(<MediaPreviewGrid items={items} reportable />);
  click("Open full size: profile photo");
  fireEvent.keyDown(window, { key: "ArrowRight" });
  fireEvent.keyDown(window, { key: "Escape" });
  click("Report video");
  chooseReason();
  click("Send report");
  await screen.findByText(receipt.id);
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ subjectType: "media", subjectId: "clip-id", reason: "fraud" });
});

it("TC-SUP-002-A hides server details, handles limits and cancels without another submission", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ message: "internal details" }, { status: 429 }));
  vi.stubGlobal("fetch", send);
  render(<SafetyActions subjectType="interaction" subjectId="connection-id" label="invitation" />);
  click("Report invitation");
  chooseReason();
  click("Send report");
  await screen.findByText(/Too many attempts/);
  expect(screen.queryByText("internal details")).toBeNull();
  click("Cancel");
  expect(send).toHaveBeenCalledTimes(1);
});

it("TC-SUP-002-A suppresses double submit and discards a job report receipt after account replacement", async () => {
  let finish!: (reply: Response) => void;
  const send = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal("fetch", send);
  render(<SafetyActions subjectType="job" subjectId="job-id" label="job" />);
  click("Report job");
  chooseReason();
  const button = screen.getByRole("button", { name: "Send report" });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  document.cookie = WEB_SESSION_MARKER + "=" + "b".repeat(43);
  finish(Response.json(receipt, { status: 201 }));
  await screen.findByText("Sign-in changed");
  expect(screen.queryByText(receipt.id)).toBeNull();
});
