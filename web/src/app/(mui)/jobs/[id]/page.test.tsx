// @vitest-environment jsdom
import type { ReactNode } from "react";
import { jobCommon } from "@illamhelp/shared-types/messages/jobCommon";
import { jobDetails } from "@illamhelp/shared-types/messages/jobDetails";
import { jobBooking } from "@illamhelp/shared-types/messages/jobBooking";
import { ApiRequestError } from "@/lib/api";
import { jobRecovery } from "@illamhelp/shared-types/messages/jobRecovery";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import JobDetailPage from "./page";

const owner = "IH-74501";
const worker = "IH-82210";
const member = { publicUserId: worker };
const createdAt = "2026-12-12T10:20:00Z";
const job = { id: "repair", title: "पंखे की मरम्मत", description: "پنکھا", status: "posted",
  seekerUserId: owner, visibility: "public", createdAt, updatedAt: createdAt };
const applicant = { id: "entry", providerUserId: worker, createdAt, status: "shortlisted" };
const { getJob, applicants, accept, start } = vi.hoisted(() => ({
  getJob: vi.fn(), applicants: vi.fn(), accept: vi.fn(), start: vi.fn()
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "repair" }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: "fixture", user: member })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(),
  getJob,
  listJobApplications: applicants,
  acceptJobApplication: accept,
  startBooking: start,
  listJobMediaPage: async () => ({ items: [], nextCursor: null }),
  listOwnJobMedia: async () => [],
  getProfileByUserId: async (userId: string) => ({ userId, displayName: "Asha", serviceCategories: [] })
}));

beforeEach(() => {
  member.publicUserId = worker;
  getJob.mockResolvedValue(job);
  applicants.mockResolvedValue({ items: [applicant], total: 1, nextCursor: null });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("TC-APP-008-A explains private verification without blocking an application", async () => {
  applicants.mockResolvedValueOnce({ items: [], total: 0, nextCursor: null });
  render(<JobDetailPage />);
  await screen.findByText(jobCommon.applicationVerification);
  expect(screen.getByRole("button", { name: jobCommon.submit }).hasAttribute("disabled")).toBe(false);
});

it("keeps the owner's shortlist private and preserves the original job text", async () => {
  render(<JobDetailPage />);
  await screen.findByRole("button", { name: jobCommon.withdraw });
  expect(screen.getByText(job.title)).toBeTruthy();
  expect(screen.getByText(job.description).dir).toBe("auto");
  expect(screen.getByText(/Application submitted on/).textContent).toContain(jobCommon.withdrawalFinal);
  expect(document.body.textContent).not.toMatch(/shortlist/i);
});

it.each([
  ["withdrawn", jobDetails.withdrawn],
  ["rejected", jobDetails.rejected],
  ["cancelled", jobDetails.cancelled],
  ["private-state", jobDetails.applicationUnknown]
])("shows safe final copy and prevents reapplication for %s", async (status, message) => {
  applicants.mockResolvedValueOnce({ items: [{ ...applicant, status }], total: 1, nextCursor: null });
  render(<JobDetailPage />);
  await screen.findByText(message);
  expect(document.body.textContent).not.toContain("private-state");
  expect(screen.queryByRole("button", { name: jobCommon.submit })).toBeNull();
  expect(screen.queryByRole("button", { name: jobCommon.withdraw })).toBeNull();
});

it("offers a retry without exposing a server error", async () => {
  getJob.mockRejectedValueOnce(new Error("private failure"));
  render(<JobDetailPage />);
  await screen.findByText(jobDetails.loadError);
  expect(document.body.textContent).not.toContain("private failure");
  fireEvent.click(screen.getByRole("button", { name: jobDetails.retry }));
  await screen.findByText(job.title);
  expect(screen.queryByText(jobDetails.loadError)).toBeNull();
});

it("isolates the filename in upload errors and treats braces as literal text", async () => {
  member.publicUserId = owner;
  render(<JobDetailPage />);
  const picker = await screen.findByLabelText(jobDetails.mediaPicker);
  const file = new File(["test"], "فائل\u202e{name}.txt", { type: "text/plain" });
  fireEvent.change(picker, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: jobDetails.upload }));
  const message = await screen.findByText(/Only job photos and videos are supported/);
  expect(message.textContent).toContain("\u2068فائل{name}.txt\u2069");
  expect(message.textContent).not.toContain("\u202e");
});

it("TC-APP-008-A keeps an ineligible applicant on the private shortlist without exposing the reason", async () => {
  member.publicUserId = owner;
  accept.mockRejectedValueOnce(new ApiRequestError("private document marker", 409, "APPLICANT_NOT_ELIGIBLE"));
  render(<JobDetailPage />);
  fireEvent.click(await screen.findByRole("button", { name: jobDetails.shortlist }));
  await screen.findByText("Showing 1 of 1 shortlisted applicant");
  fireEvent.click(screen.getByRole("button", { name: jobDetails.reviewAssignment }));
  fireEvent.click(screen.getByRole("button", { name: jobDetails.assign }));
  await screen.findByText(jobDetails.applicantUnavailable);
  expect(screen.getByText("Showing 1 of 1 shortlisted applicant")).toBeTruthy();
  expect(screen.queryByRole("button", { name: jobDetails.assign })).toBeNull();
  expect(screen.queryByText(jobDetails.assigned)).toBeNull();
  expect(document.body.textContent).not.toMatch(/private document marker|Government ID|verification/i);
  expect(accept).toHaveBeenCalledTimes(1);
});

it("TC-APP-008-A reconciles a stale start without losing cancellation or exposing server text", async () => {
  const assigned = { ...job, status: "accepted", assignedProviderUserId: worker, acceptedApplicationId: applicant.id };
  getJob.mockResolvedValueOnce(assigned).mockResolvedValue({ ...assigned, bookingPaused: true });
  start.mockRejectedValueOnce(new ApiRequestError("private marker", 409, "WORKER_VERIFICATION_REQUIRED"));
  render(<JobDetailPage />);
  fireEvent.click(await screen.findByRole("button", { name: jobBooking.start }));
  await screen.findByText(jobBooking.pausedWorker);
  expect(screen.queryByRole("button", { name: jobBooking.start })).toBeNull();
  expect(screen.getByRole("button", { name: jobDetails.reviewCancel })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/private marker|Job started/);
  expect(start).toHaveBeenCalledTimes(1);
});

it("TC-APP-008-B keeps the owner's controls private while work is paused", async () => {
  member.publicUserId = owner;
  getJob.mockResolvedValue({ ...job, status: "in_progress", assignedProviderUserId: worker, bookingPaused: true });
  render(<JobDetailPage />);
  await screen.findByText(jobBooking.pausedOwner);
  expect(screen.queryByRole("button", { name: jobBooking.complete })).toBeNull();
  expect(screen.getByRole("button", { name: jobDetails.reviewCancel })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Government ID|verification/i);
});

it("counts only the selected list and blocks assignment if the prompt changes after review", async () => {
  member.publicUserId = owner;
  applicants.mockResolvedValueOnce({
    items: [applicant, { ...applicant, id: "other", providerUserId: "IH-20491", status: "applied" }],
    total: 2, nextCursor: null
  });
  const page = render(<JobDetailPage />);
  await screen.findByText("Showing 2 of 2 applicants");
  fireEvent.click(screen.getByRole("button", { name: jobDetails.shortlist }));
  await screen.findByText("Showing 1 of 1 shortlisted applicant");
  fireEvent.click(screen.getByRole("button", { name: jobDetails.reviewAssignment }));
  expect(screen.getByText(jobDetails.assignmentPrompt({ member: worker }))).toBeTruthy();
  const { assignmentPrompt } = jobDetails;
  try {
    Object.assign(jobDetails, { assignmentPrompt: () => "changed prompt" });
    fireEvent.click(screen.getByRole("button", { name: jobDetails.assign }));
    await screen.findByText(jobRecovery.message);
  } finally {
    Object.assign(jobDetails, { assignmentPrompt });
  }
  page.rerender(<JobDetailPage />);
  expect(screen.queryByRole("button", { name: jobDetails.assign })).toBeNull();
  expect(document.body.textContent).not.toContain(worker);
  expect(accept).not.toHaveBeenCalled();
});
