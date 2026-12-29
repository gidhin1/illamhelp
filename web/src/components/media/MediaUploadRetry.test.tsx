// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PublicProfilePage from "@/app/(mui)/profile/[userId]/page";
import ProfilePage from "@/app/(mui)/profile/page";
import VerificationPage from "@/app/(mui)/verification/page";
import JobDetailPage from "@/app/(mui)/jobs/[id]/page";
import { videoTooLongRejection } from "../../../../packages/media-client/test/fixture";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "job-id", userId: "IH-5001" }) }));

const badge = vi.hoisted(() => ({ verified: false }));
const member = { publicUserId: "IH-5000", userId: "owner" };
const { ticket, complete, list, listJob, listDocuments, verification, submit, appeal } = vi.hoisted(() => ({
  ticket: vi.fn(), complete: vi.fn(), list: vi.fn(), listJob: vi.fn(), listDocuments: vi.fn(), verification: vi.fn(), submit: vi.fn(), appeal: vi.fn()
}));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: "fixture", user: member })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(),
  createMediaUploadTicket: ticket,
  completeMediaUpload: complete,
  requestMediaReview: appeal,
  listMyMediaPage: list,
  getMyDashboard: async () => ({
    profile: { userId: member.publicUserId, displayName: "Anita", serviceCategories: [], verified: badge.verified }, recentJobs: []
  }),
  listPublicApprovedMediaPage: async () => ({ items: [], nextCursor: null }),
  getMyVerification: verification,
  submitVerification: submit,
  listVerificationDocumentsPage: listDocuments,
  getJob: async () => ({ id: "job-id", title: "Repair", status: "posted", seekerUserId: member.publicUserId,
    createdAt: "2026-12-01T12:00:00Z", updatedAt: "2026-12-01T12:00:00Z" }),
  listJobApplications: async () => ({ items: [], nextCursor: null, total: 0 }),
  listJobMediaPage: async () => ({ items: [], nextCursor: null }),
  listOwnJobMedia: listJob,
  getProfileByUserId: async (userId: string) => ({ userId, displayName: "Anita", serviceCategories: [], contact: {}, visibility: {}, verified: badge.verified })
}));

const put = vi.fn(async () => new Response(null, { headers: { etag: '"uploaded"' } }));
const quota = Object.assign(new Error("private error"), { statusCode: 429 });
function upload(name: string) {
  return { mediaId: name, uploadUrl: "/private-upload/" + name, requiredHeaders: {} };
}
function receipt(id: string) {
  return {
    id, purpose: "profile", kind: id.endsWith(".mp4") ? "video" : "image", state: "scanning",
    objectKey: "profile/" + id, fileSizeBytes: 128, createdAt: "2026-12-01T12:00:00Z"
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
  listJob.mockResolvedValue([]);
  verification.mockResolvedValue(null);
  listDocuments.mockResolvedValue({ items: [], nextCursor: null });
  ticket.mockImplementation(async ({ originalFileName }) => upload(originalFileName));
  complete.mockImplementation(async (id: string) => receipt(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  badge.verified = false;
});

it.each([false, true])("TC-VER-008-B self and public pages use the current badge (%s) independently of request history", async verified => {
  badge.verified = verified;
  if (verified) verification.mockRejectedValue(new Error("Request history unavailable"));
  else verification.mockResolvedValue({ status: "approved", bookingEligible: false });
  for (const Page of [ProfilePage, PublicProfilePage]) {
    const { unmount } = render(<Page />);
    await screen.findByRole("heading", { name: "Anita", level: 2 });
    expect(Boolean(screen.queryByText("Verified profile"))).toBe(verified);
    expect(verification).not.toHaveBeenCalled();
    unmount();
  }
});

it.each(["profile", "job"])("TC-MED-006-B handles the last public slot being taken during a %s appeal", async purpose => {
  const item = { ...receipt("file.jpeg"), purpose, jobId: purpose === "job" ? "job-id" : null,
    state: "rejected", appealEligible: true, rejectionMessage: "The photo format did not match." };
  list.mockResolvedValue({ items: [item], nextCursor: null });
  listJob.mockResolvedValue([item]);
  appeal.mockRejectedValueOnce(quota).mockResolvedValueOnce({ ...item, state: "appeal_pending", appealEligible: false });
  render(purpose === "profile" ? <ProfilePage /> : <JobDetailPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Request review" }));
  await screen.findByText("We couldn’t queue your review. Wait for a review to finish or try again later.");
  expect(document.body.textContent).not.toContain("private error");
  expect(screen.getByText(item.rejectionMessage)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Request review" }));
  await screen.findByText(/Review requested\./);
  expect(appeal.mock.calls).toEqual([[item.id, "fixture"], [item.id, "fixture"]]);
  expect(screen.queryByRole("button", { name: "Request review" })).toBeNull();
  expect(document.body.textContent).not.toContain("We couldn’t queue");
});

it.each(["profile", "job"])("TC-MOD-011-A shows the trim instruction without an appeal when reopening a %s video", async purpose => {
  const Page = purpose === "profile" ? ProfilePage : JobDetailPage;
  const panel = purpose + "-media-upload";
  const video = { ...receipt("long.mp4"), purpose, jobId: purpose === "job" ? "job-id" : null };
  const rejected = { ...video, ...videoTooLongRejection };
  if (purpose === "profile") {
    list.mockResolvedValueOnce({ items: [video], nextCursor: null }).mockResolvedValue({ items: [rejected], nextCursor: null });
  } else {
    listJob.mockResolvedValueOnce([video]).mockResolvedValue([rejected]);
  }
  const first = render(<Page />);
  await screen.findByTestId(panel + "-pending");
  first.unmount();

  render(<Page />);
  const history = await screen.findByTestId(panel + "-rejected");
  expect(within(history).getByText(rejected.rejectionMessage)).toBeTruthy();
  expect(history.textContent).not.toMatch(/technical_|long\.mp4/);
  expect(screen.queryByRole("button", { name: "Request review" })).toBeNull();
  expect(screen.queryByTestId(panel + "-pending")).toBeNull();
});

it("TC-APP-008-A uses the current profile badge even if a past request was approved", async () => {
  verification.mockResolvedValue({ status: "approved", bookingEligible: false });
  render(<ProfilePage />);
  await screen.findByText("Anita");
  expect(screen.queryByText("Verified profile")).toBeNull();
  expect(verification).not.toHaveBeenCalled();
});

it("TC-APP-008-A requires a fresh Government ID after losing eligibility and never auto-attaches old files", async () => {
  const prior = { status: "approved", bookingEligible: false, createdAt: "2026-11-01T00:00:00Z",
    documentType: "utility_bill", documentMediaIds: ["previous"] };
  verification.mockResolvedValue(prior);
  const file = { ...receipt("previous"), purpose: "verification_document" };
  listDocuments.mockResolvedValue({ items: [file, { ...file, id: "unrelated" }], nextCursor: null });
  complete.mockResolvedValue({ ...file, id: "record.jpg" });
  submit.mockResolvedValue({ ...prior, status: "pending", documentType: "government_id", documentMediaIds: ["record.jpg"] });
  render(<VerificationPage />);
  await screen.findByText(/upload a new Government ID/);
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  expect((screen.getByRole("radio", { name: "Government ID" }) as HTMLInputElement).checked).toBe(true);
  const send = screen.getByRole("button", { name: "Submit verification request" });
  expect(send.hasAttribute("disabled")).toBe(true);
  select("Choose private verification document", "record.jpg");
  fireEvent.click(screen.getByRole("button", { name: "Upload private document" }));
  const photo = await screen.findByRole("checkbox", { name: /^Photo 1 · .*Latest upload/ });
  expect((photo as HTMLInputElement).checked).toBe(false);
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(photo);
  await screen.findByText("1 document selected · 128 bytes");
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /I’ve reviewed/ }));
  fireEvent.click(send);
  await screen.findByText("Pending review");
  expect(submit).toHaveBeenCalledWith({ documentType: "government_id", documentMediaIds: ["record.jpg"] }, "fixture");
  expect(screen.queryByLabelText("Choose private verification document")).toBeNull();
});

it("TC-VER-010-A reviews distinct uploads across pages and sends only the final confirmed selection", async () => {
  const file = { ...receipt("abandoned.jpg"), purpose: "verification_document" };
  const items = Array.from({ length: 50 }, (_, index) => ({ ...file, id: "private-" + index }));
  const older = { ...file, id: "earlier.jpg", createdAt: "2026-10-01T00:00:00Z" };
  listDocuments.mockResolvedValueOnce({ items, nextCursor: "older" })
    .mockRejectedValueOnce(new Error("Network failure"))
    .mockResolvedValueOnce({ items: [items[49], older], nextCursor: null });
  submit.mockResolvedValue({ status: "pending", bookingEligible: false, createdAt: file.createdAt,
    documentType: "government_id", documentMediaIds: [older.id] });
  render(<VerificationPage />);
  const send = await screen.findByRole("button", { name: "Submit verification request" });
  const first = screen.getByLabelText(/^Photo 1 ·/) as HTMLInputElement;
  expect(first.checked).toBe(false);
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(first);
  fireEvent.click(screen.getByLabelText(/I’ve reviewed/));
  expect(send.hasAttribute("disabled")).toBe(false);
  const more = screen.getByRole("button", { name: "Load older documents" });
  fireEvent.click(more);
  await screen.findByText(/Couldn’t load older documents/);
  expect(first.checked).toBe(true);
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(more);
  const last = await screen.findByLabelText(/^Photo 51 ·/);
  expect(listDocuments).toHaveBeenLastCalledWith("fixture", "older");
  expect(screen.queryByLabelText(/^Photo 52 ·/)).toBeNull();
  expect(document.body.textContent).not.toMatch(/private-0|abandoned\.jpg|earlier\.jpg/);
  fireEvent.click(last);
  fireEvent.click(screen.getByLabelText("Show selected only"));
  expect(screen.queryByLabelText(/^Photo 2 ·/)).toBeNull();
  expect(screen.getByText("2 documents selected · 256 bytes")).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/I’ve reviewed/));
  fireEvent.click(first);
  expect(send.hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("1 document selected · 128 bytes")).toBeTruthy();
  expect(within(screen.getByRole("list")).getByText(/^Photo 51 ·/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/I’ve reviewed/));
  fireEvent.change(screen.getByLabelText("Notes for the reviewer (optional)"), { target: { value: "Updated" } });
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByLabelText(/I’ve reviewed/));
  fireEvent.click(send);
  await screen.findByText("Pending review");
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    documentType: "government_id", documentMediaIds: [older.id], notes: "Updated"
  }, "fixture");
});

it("TC-VER-010-A blocks a stale continuation and resets review on refresh", async () => {
  const file = { ...receipt("prior.jpg"), purpose: "verification_document" };
  listDocuments.mockResolvedValue({ items: [file], nextCursor: "repeat" });
  render(<VerificationPage />);
  fireEvent.click(await screen.findByLabelText(/^Photo 1 ·/));
  fireEvent.click(screen.getByLabelText(/I’ve reviewed/));
  fireEvent.click(screen.getByRole("button", { name: "Load older documents" }));
  await screen.findByText(/Refresh verification and select/);
  expect(screen.queryByRole("button", { name: "Submit verification request" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh verification" }));
  const first = await screen.findByLabelText(/^Photo 1 ·/);
  expect((first as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByLabelText(/I’ve reviewed/)).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("TC-MOD-011-A shows private video feedback on reopen and clears it after replacement", async () => {
  const video = { ...receipt("private.mp4"), purpose: "verification_document", ...videoTooLongRejection };
  listDocuments.mockResolvedValue({ items: [video], nextCursor: null });
  render(<VerificationPage />);
  await screen.findByText(video.rejectionMessage);
  expect(document.body.textContent).not.toMatch(/private\.mp4|technical_|Request review/);
  expect(screen.getByRole("button", { name: "Submit verification request" }).hasAttribute("disabled")).toBe(true);
  const replacement = { ...receipt("short.mp4"), purpose: "verification_document" };
  listDocuments.mockResolvedValue({ items: [replacement, video], nextCursor: null });
  fireEvent.click(screen.getByRole("button", { name: "Refresh verification" }));
  const videoChoice = await screen.findByRole("checkbox", { name: /^Video 1 ·/ });
  expect((videoChoice as HTMLInputElement).checked).toBe(false);
  fireEvent.click(videoChoice);
  await screen.findByText("1 document selected · 128 bytes");
  expect(screen.queryByText(video.rejectionMessage)).toBeNull();
});

it.each(["pending", "under_review"])("TC-MOD-011-A limits %s status feedback to attached private videos", async status => {
  const video = { ...receipt("private.mp4"), purpose: "verification_document", ...videoTooLongRejection };
  const other = { ...video, id: "unrelated", rejectionMessage: "Unrelated file" };
  verification.mockResolvedValue({ status, bookingEligible: false, createdAt: video.createdAt, documentType: "government_id", documentMediaIds: [video.id] });
  listDocuments.mockResolvedValueOnce({ items: [other], nextCursor: "next" })
    .mockResolvedValue({ items: [video], nextCursor: null });
  render(<VerificationPage />);
  await screen.findByText(/This video is longer/);
  expect(listDocuments).toHaveBeenCalledWith("fixture", "next");
  expect(document.body.textContent).toContain(video.rejectionMessage);
  expect(document.body.textContent).toContain("You can upload a replacement when your request shows “Needs changes”.");
  expect(document.body.textContent).not.toMatch(/Unrelated file|private\.mp4|technical_|Request review|Submit verification request/);
  expect(screen.queryByLabelText("Choose private verification document")).toBeNull();
});

it("TC-MOD-011-A avoids a success message when verification confirmation returns a rejected video", async () => {
  complete.mockResolvedValueOnce({ ...receipt("long.mp4"), purpose: "verification_document", ...videoTooLongRejection });
  render(<VerificationPage />);
  await screen.findByLabelText("Choose private verification document");
  select("Choose private verification document", "long.mp4");
  fireEvent.click(screen.getByRole("button", { name: "Upload private document" }));
  await screen.findByText(videoTooLongRejection.rejectionMessage);
  expect(screen.queryByText(/Document uploaded/)).toBeNull();
  select("Choose private verification document", "short.mp4");
  expect(screen.queryByText(videoTooLongRejection.rejectionMessage)).toBeNull();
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
  await screen.findByText(document ? "Document uploaded. Select it below to include it in this request." : "1 job file uploaded for review.");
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
