// @vitest-environment jsdom
import { jobCommon } from "@illamhelp/shared-types/messages/jobCommon";
import { jobLists } from "@illamhelp/shared-types/messages/jobLists";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { JobsWorkspace } from "./JobsWorkspace";

const calls = vi.hoisted(() => ({
  listJobInventory: vi.fn(), createJob: vi.fn(), applyToJob: vi.fn()
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: "fixture", user: { publicUserId: "member" }, signOut: vi.fn() })
}));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), ...calls }));
vi.mock("@/components/SafetyActions", () => ({ SafetyActions: () => null }));

const job = {
  id: "listing", title: "Fix पाइप پائپ", category: "പ്ലംബർ", status: "posted",
  locationLabel: "Pune", locationText: "private street", visibility: "connections_only",
  reason: { match: "trade", area: "Pune" },
  createdAt: "2026-06-08T12:00:00Z", action: "apply"
};
const listing = { id: job.id, job };
const page = { items: [listing], nextCursor: null, recommendedAvailable: true };
const lists = { ...jobLists };
const common = { ...jobCommon };

afterEach(() => {
  cleanup();
  Object.assign(jobLists, lists);
  Object.assign(jobCommon, common);
  vi.resetAllMocks();
});

it("TC-LNG-004-A keeps filter and sort values independent from labels and isolates member text", async () => {
  calls.listJobInventory.mockResolvedValue(page);
  render(<JobsWorkspace />);
  const row = await screen.findByRole("article");
  expect(within(row).getByRole("link", { name: job.title }).getAttribute("href")).toBe("/jobs/listing");
  expect(Array.from(row.querySelectorAll("bdi"), item => item.textContent))
    .toEqual(expect.arrayContaining([job.title, job.category, job.locationLabel]));
  expect(row.textContent).not.toContain(job.locationText);
  expect(row.textContent).not.toContain(common.trade);
  expect(row.textContent).toContain("Visibility: \u2068Connections only\u2069");
  fireEvent.change(screen.getByLabelText(lists.trade), { target: { value: job.category } });
  fireEvent.change(screen.getByLabelText(lists.area), { target: { value: job.locationLabel } });
  fireEvent.click(screen.getByRole("button", { name: lists.find }));
  fireEvent.change(await screen.findByLabelText(lists.sort), { target: { value: "recommended" } });
  await waitFor(() => expect(calls.listJobInventory).toHaveBeenLastCalledWith(
    "discover", "fixture", { category: job.category, q: "", area: job.locationLabel, sort: "recommended" },
    undefined, expect.any(AbortSignal)
  ));
  expect(await screen.findByRole("button", { name: lists.browseNewest })).toBeDefined();
  expect(screen.getByRole("article").textContent).toContain("\u2068Matches your trade\u2069 · \u2068Pune\u2069");
});

it("TC-LNG-004-A retains the current page and cursor after an unreadable server response", async () => {
  calls.listJobInventory.mockResolvedValueOnce({ ...page, nextCursor: "opaque" })
    .mockRejectedValueOnce(new Error("private diagnostic"))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  render(<JobsWorkspace />);
  fireEvent.click(await screen.findByRole("button", { name: lists.loadMore }));
  expect((await screen.findByRole("alert")).textContent).toBe(lists.moreError);
  expect(screen.getByRole("article").textContent).toContain(job.title);
  expect(document.body.textContent).not.toContain("private diagnostic");
  fireEvent.click(screen.getByRole("button", { name: lists.retryMore }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(calls.listJobInventory.mock.calls.map(call => call[3])).toEqual([undefined, "opaque", "opaque"]);
  expect(screen.getAllByRole("article")).toHaveLength(1);
});

it("TC-LNG-004-A identifies every invalid job field before sending or discarding the draft", async () => {
  calls.listJobInventory.mockResolvedValue({ ...page, items: [] });
  render(<JobsWorkspace section="posted" />);
  await screen.findByText(lists.noPosted);
  const edit = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  };
  edit(lists.category, "p");
  edit(lists.location, "k");
  edit(lists.title, "abc");
  edit(lists.description, "Description is long enough.");
  edit(lists.visibility, "connections_only");
  const submit = screen.getByRole("button", { name: lists.post });
  fireEvent.click(submit);
  expect(screen.getByRole("alert").textContent)
    .toBe([lists.categoryMinimum, lists.titleMinimum, lists.locationMinimum].join(", "));
  expect((screen.getByLabelText(lists.title) as HTMLInputElement).value).toBe("abc");
  expect((screen.getByLabelText(lists.visibility) as HTMLSelectElement).value).toBe("connections_only");

  edit(lists.category, job.category);
  edit(lists.location, job.locationLabel);
  edit(lists.title, job.title);
  edit(lists.description, "         a");
  edit(lists.publicLocation, "a".repeat(161));
  fireEvent.click(submit);
  expect(screen.getByRole("alert").textContent).toBe([lists.descriptionMinimum, lists.publicLocationMaximum].join(", "));
  expect(calls.createJob).not.toHaveBeenCalled();
});

it("TC-LNG-004-A sends the stable audience value and discards stale lists when posting", async () => {
  let returnOldPage!: (value: typeof page) => void;
  calls.listJobInventory.mockResolvedValueOnce({ ...page, items: [] })
    .mockImplementationOnce(() => new Promise(resolve => { returnOldPage = resolve; }))
    .mockResolvedValueOnce(page);
  const description = "Change the pipe fitting.";
  calls.createJob.mockResolvedValue({ ...job, description });
  render(<JobsWorkspace section="posted" />);
  await screen.findByText(lists.noPosted);
  fireEvent.click(screen.getByRole("button", { name: lists.refresh }));
  const signal = calls.listJobInventory.mock.calls[1][4] as AbortSignal;
  for (const [label, value] of [
    [lists.category, job.category], [lists.title, job.title], [lists.description, description],
    [lists.location, job.locationText], [lists.publicLocation, job.locationLabel], [lists.visibility, job.visibility]
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: lists.post }));
  await screen.findByRole("article");
  expect(calls.createJob).toHaveBeenCalledExactlyOnceWith({
    category: job.category, title: job.title, description, locationText: job.locationText,
    locationLabel: job.locationLabel, visibility: "connections_only"
  }, "fixture");
  expect(signal.aborted).toBe(true);
  await act(async () => returnOldPage({ ...page, items: [] }));
  expect(screen.getByRole("article").textContent).toContain(job.title);
});

it("TC-LNG-004-E rejects a changed application instruction inside the dialog without reviving the draft", async () => {
  calls.listJobInventory.mockResolvedValue(page);
  const view = render(<JobsWorkspace />);
  fireEvent.click(await screen.findByRole("button", { name: common.applyJob }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("\u2068" + job.title + "\u2069");
  const input = within(dialog).getByLabelText(common.applicationMessage);
  expect(within(dialog).getByText(common.applicationVerification)).toBeTruthy();
  fireEvent.change(input, { target: { value: "private note" } });
  Object.assign(jobCommon, { submit: "altered instructions" });
  fireEvent.submit(input.closest("form")!);
  expect(calls.applyToJob).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.textContent).not.toContain("private note");
  Object.assign(jobCommon, common);
  view.rerender(<JobsWorkspace />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls.applyToJob).not.toHaveBeenCalled();
});

it("TC-LNG-004-E blocks a post when audience guidance changes before submission", async () => {
  calls.listJobInventory.mockResolvedValue({ items: [], nextCursor: null });
  render(<JobsWorkspace section="posted" />);
  await screen.findByText(lists.noPosted);
  const visibility = screen.getByLabelText(lists.visibility);
  fireEvent.change(visibility, { target: { value: "connections_only" } });
  expect((visibility as HTMLSelectElement).value).toBe("connections_only");
  Object.assign(jobLists, { visibilityHint: "" });
  fireEvent.submit(visibility.closest("form")!);
  expect(calls.createJob).not.toHaveBeenCalled();
  expect(screen.queryByLabelText(lists.visibility)).toBeNull();
});

it("TC-APP-007-A keeps a cancelled job final when the listing is inaccessible", async () => {
  calls.listJobInventory.mockResolvedValue({ items: [{
    id: "application", job: null, applicationStatus: "cancelled", submittedAt: job.createdAt
  }], nextCursor: null });
  render(<JobsWorkspace section="applications" />);
  const row = await screen.findByRole("article");
  expect(row.textContent).toContain(lists.unavailable);
  expect(row.textContent).toContain("Job cancelled · ");
  expect(within(row).queryByRole("button")).toBeNull();
});
