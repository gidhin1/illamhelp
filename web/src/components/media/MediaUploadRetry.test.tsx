// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProfilePage from "@/app/(mui)/profile/page";
import VerificationPage from "@/app/(mui)/verification/page";
import JobDetailPage from "@/app/(mui)/jobs/[id]/page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "job-id" }) }));

const member = { publicUserId: "IH-5000", userId: "owner" };
const { ticket, complete, list } = vi.hoisted(() => ({
  ticket: vi.fn(), complete: vi.fn(), list: vi.fn()
}));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: "fixture", user: member })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(),
  createMediaUploadTicket: ticket,
  completeMediaUpload: complete,
  listMyMediaPage: list,
  getMyDashboard: async () => ({
    profile: { userId: member.publicUserId, displayName: "Anita", serviceCategories: [] }, recentJobs: []
  }),
  listPublicApprovedMediaPage: async () => ({ items: [], nextCursor: null }),
  getMyVerification: async () => null,
  listVerificationDocumentsPage: async () => ({ items: [], nextCursor: null }),
  getJob: async () => ({ id: "job-id", title: "Repair", status: "posted", seekerUserId: member.publicUserId,
    createdAt: "2026-12-01T12:00:00Z", updatedAt: "2026-12-01T12:00:00Z" }),
  listJobApplications: async () => ({ items: [], nextCursor: null, total: 0 }),
  listJobMediaPage: async () => ({ items: [], nextCursor: null }),
  listOwnJobMedia: async () => [],
  getProfileByUserId: async () => ({ userId: member.publicUserId, displayName: "Anita", serviceCategories: [] })
}));

const put = vi.fn(async () => new Response(null, { headers: { etag: '"uploaded"' } }));
const quota = Object.assign(new Error("private error"), { statusCode: 429 });
function upload(name: string) {
  return { mediaId: name, uploadUrl: "/private-upload/" + name, requiredHeaders: {} };
}
function receipt(id: string) {
  return {
    id, purpose: "profile", kind: id.endsWith(".mp4") ? "video" : "image", state: "scanning",
    objectKey: "profile/" + id, createdAt: "2026-12-01T12:00:00Z"
  };
}
function select(label: string, ...names: string[]) {
  const files = names.map(name => Object.assign(new File(["x"], name, {
    type: name.endsWith(".mp4") ? "video/mp4" : "image/jpeg"
  }), { arrayBuffer: async () => new ArrayBuffer(1) }));
  fireEvent.change(screen.getByLabelText(label), { target: { files } });
}

beforeEach(() => {
  vi.stubGlobal("fetch", put);
  vi.stubGlobal("crypto", { subtle: { digest: async () => new ArrayBuffer(32) } });
  list.mockResolvedValue({ items: [], nextCursor: null });
  ticket.mockImplementation(async ({ originalFileName }) => upload(originalFileName));
  complete.mockImplementation(async (id: string) => receipt(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each(["ticket", "completion"])("TC-REL-011-B retries only unfinished profile work after a second %s is throttled", async step => {
  let refuse!: (error: Error) => void;
  const delayed = () => new Promise((_, reject) => { refuse = reject; });
  if (step === "ticket") ticket.mockResolvedValueOnce(upload("one.jpg")).mockImplementationOnce(delayed);
  else complete.mockResolvedValueOnce(receipt("one.jpg")).mockImplementationOnce(delayed);
  render(<ProfilePage />);
  await screen.findByText("Anita");
  select("Choose photos or videos", "one.jpg", "two.mp4");
  const start = screen.getByRole("button", { name: "Upload 2 files" });
  act(() => { start.click(); start.click(); });
  const pending = await screen.findByTestId("profile-media-upload-pending");
  expect(within(pending).getByText("one.jpg")).toBeTruthy();
  const selected = within(screen.getByTestId("profile-media-upload-selected"));
  expect(selected.queryByText("one.jpg")).toBeNull();
  expect(selected.getByText("two.mp4")).toBeTruthy();
  expect(selected.getByRole("button", { name: "Clear selection" }).hasAttribute("disabled")).toBe(true);
  await act(async () => refuse(quota));
  expect(screen.getByText(/Too many requests/)).toBeTruthy();
  expect(screen.getByText("1 profile file uploaded for review.")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/private error|private-upload/);
  fireEvent.click(selected.getByRole("button", { name: "Upload for review" }));
  await within(pending).findByText("two.mp4");
  expect(within(pending).getAllByText("one.jpg")).toHaveLength(1);
  expect(screen.queryByTestId("profile-media-upload-selected")).toBeNull();
  expect(screen.queryByText(/Too many requests/)).toBeNull();
  expect(screen.getByText("0 approved")).toBeTruthy();
  expect(ticket.mock.calls.map(([payload]) => payload.originalFileName)).toEqual(
    step === "ticket" ? ["one.jpg", "two.mp4", "two.mp4"] : ["one.jpg", "two.mp4"]);
  expect(put).toHaveBeenCalledTimes(2);
  expect(complete.mock.calls.map(([id]) => id)).toEqual(
    step === "completion" ? ["one.jpg", "two.mp4", "two.mp4"] : ["one.jpg", "two.mp4"]);
  expect(complete).toHaveBeenLastCalledWith("two.mp4", { etag: "uploaded" }, "fixture");
});

it("keeps a profile picture separate from the work selection and a late owner list", async () => {
  let respond!: () => void;
  list.mockImplementationOnce(() => new Promise(resolve => {
    respond = () => resolve({ items: [receipt("prior.jpg")], nextCursor: null });
  }));
  render(<ProfilePage />);
  await screen.findByText("Anita");
  select("Choose photos or videos", "work.mp4");
  select("Choose profile picture", "portrait.jpg");
  fireEvent.click(screen.getByRole("button", { name: "Submit photo for review" }));
  await screen.findByText("Profile picture uploaded for review.");
  await act(async () => respond());
  const pending = within(screen.getByTestId("profile-media-upload-pending"));
  expect(pending.getByText("portrait.jpg")).toBeTruthy();
  expect(pending.getByText("prior.jpg")).toBeTruthy();
  expect(screen.getByTestId("profile-media-upload-selected").textContent).toContain("work.mp4");
  expect(ticket).toHaveBeenCalledOnce();
});

it.each(["job", "verification_document"])("TC-REL-011-B confirms the original %s upload after a quota refusal", async purpose => {
  const document = purpose === "verification_document";
  const file = document ? "proof.jpg" : "work.mp4";
  complete.mockRejectedValueOnce(quota).mockResolvedValueOnce({
    ...receipt(file), purpose, jobId: document ? null : "job-id"
  });
  render(document ? <VerificationPage /> : <JobDetailPage />);
  const picker = document ? "Choose private verification document" : "Choose job photos or videos";
  await screen.findByLabelText(picker);
  select(picker, file);
  const button = () => screen.getByRole("button", { name: document ? "Upload private document" : "Upload for review" });
  fireEvent.click(button());
  await screen.findByText(/Too many requests/);
  expect(screen.getByText(file)).toBeTruthy();
  fireEvent.click(button());
  await screen.findByText(document ? "Document uploaded. Submit your request when you’re ready." : "1 job file uploaded for review.");
  expect(ticket).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ purpose }), "fixture");
  expect(put).toHaveBeenCalledOnce();
  expect(complete.mock.calls).toEqual(Array(2).fill([file, { etag: "uploaded" }, "fixture"]));
  if (document) expect(screen.queryByText(file)).toBeNull();
});

it("TC-MED-008-A keeps unconfirmed work selected and checks the original receipt on manual retry", async () => {
  complete.mockRejectedValueOnce(new Error("Response lost"));
  render(<ProfilePage />);
  await screen.findByText("Anita");
  select("Choose photos or videos", "work.jpg");
  const button = () => screen.getByRole("button", { name: "Upload for review" });
  fireEvent.click(button());
  await screen.findByText(/Couldn’t upload the remaining files/);
  expect(screen.queryByTestId("profile-media-upload-pending")).toBeNull();
  expect(complete).toHaveBeenCalledOnce();
  fireEvent.click(button());
  await screen.findByText("1 profile file uploaded for review.");
  expect(put).toHaveBeenCalledOnce();
  expect(complete.mock.calls[1]).toEqual(complete.mock.calls[0]);
});

it.each([{ kind: "video" }, { jobId: "another-job" }])("TC-MED-002-A keeps a mismatched profile receipt out of the gallery (%o)", async mismatch => {
  complete.mockResolvedValueOnce({ ...receipt("work.jpg"), ...mismatch });
  render(<ProfilePage />);
  await screen.findByText("Anita");
  select("Choose photos or videos", "work.jpg");
  const button = () => screen.getByRole("button", { name: "Upload for review" });
  fireEvent.click(button());
  await screen.findByText(/Couldn’t upload the remaining files/);
  expect(screen.queryByTestId("profile-media-upload-pending")).toBeNull();
  fireEvent.click(button());
  await screen.findByText("1 profile file uploaded for review.");
  expect(ticket).toHaveBeenCalledOnce();
  expect(put).toHaveBeenCalledOnce();
  expect(complete.mock.calls[1]).toEqual(complete.mock.calls[0]);
});

it("TC-SCR-031-A refuses an unrelated confirmation and requires a verification refresh", async () => {
  complete.mockResolvedValueOnce(receipt("unrelated.jpg"));
  render(<VerificationPage />);
  await screen.findByLabelText("Choose private verification document");
  select("Choose private verification document", "proof.jpg");
  fireEvent.click(screen.getByRole("button", { name: "Upload private document" }));
  await screen.findByText(/We couldn’t confirm the upload/);
  expect(screen.queryByText("proof.jpg")).toBeNull();
  expect(screen.queryByText("unrelated.jpg")).toBeNull();
  expect(screen.queryByRole("button", { name: "Upload private document" })).toBeNull();
  expect(complete).toHaveBeenCalledOnce();
});

it("drops a late ticket and stops the rest of the batch when the profile unmounts", async () => {
  let finish!: () => void;
  ticket.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(upload("work.jpg")); }));
  const view = render(<ProfilePage />);
  await screen.findByText("Anita");
  select("Choose photos or videos", "work.jpg", "work.mp4");
  await act(async () => screen.getByRole("button", { name: "Upload 2 files" }).click());
  view.unmount();
  await act(async () => finish());
  expect(ticket).toHaveBeenCalledOnce();
  expect(put).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});
