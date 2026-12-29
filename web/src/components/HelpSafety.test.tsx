// @vitest-environment jsdom
import { memberCommands, SAFETY_COPY, SAFETY_SUBJECTS } from "@illamhelp/shared-types";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CONFIRMED_LOGIN_HEADER, hostedSession, WEB_SESSION_MARKER } from "@/lib/member-session";
import { clearAccessToken, SESSION_CHANGE, writeAccessToken } from "./session/session-storage";
import { HelpSafety } from "./HelpSafety";

const hostedHandle = hostedSession("a".repeat(43));

const marker = "a".repeat(43);
const id = "28e14c0e-f8a6-41e2-943e-ff199f5435ee";
const receipt = { id: "101dba08-438f-41c0-be84-f39686ed4917", status: "received", createdAt: "2026-12-17T16:30:00Z" };
const send = vi.fn();
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const edit = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const session = { user: { userId: "owner", publicUserId: "IH-345" }, accessToken: hostedHandle,
  hostedLogin: marker as string | null, loading: false };
vi.mock("@/components/session/SessionProvider", () => ({ useSession: () => session }));

beforeEach(() => {
  vi.stubGlobal("fetch", send);
  document.cookie = WEB_SESSION_MARKER + "=" + marker;
  Object.assign(session, { accessToken: hostedHandle, hostedLogin: marker, loading: false });
});

afterEach(() => {
  cleanup();
  document.cookie = WEB_SESSION_MARKER + "=; max-age=0";
  clearAccessToken();
  memberCommands.clear();
  send.mockReset();
  vi.unstubAllGlobals();
});

it.each(SAFETY_SUBJECTS)("TC-SUP-002-A files a removed or blocked $value by ID without looking it up", async ({ value, field }) => {
  send.mockResolvedValueOnce(Response.json(receipt, { status: 201 }));
  render(<HelpSafety />);
  click("Report a concern");
  edit("What are you reporting?", value);
  edit("What happened?", "privacy");
  edit(field, "https://unwanted.example/private");
  click("Send report");
  expect(screen.getByLabelText(field).getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(screen.getByLabelText(field));
  expect(send).not.toHaveBeenCalled();
  const subjectId = value === "member" ? "IH-12345" : id;
  edit(field, " " + subjectId + " ");
  click("Send report");
  await screen.findByText(receipt.id);
  expect(screen.getByText(SAFETY_COPY.received)).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
  const [url, options] = send.mock.calls[0];
  expect(url).toBe("/api/member/safety/reports");
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toEqual({ subjectId, subjectType: value, reason: "privacy" });
  click("Done");
  expect(screen.queryByText(receipt.id)).toBeNull();
});

it("TC-HLP-004-A discards private drafts while a replacement login is loading", () => {
  const view = render(<HelpSafety />);
  click("Report a concern");
  edit("Member ID", "IH-12345");
  edit("Details (optional)", "Confidential details");
  session.loading = true;
  view.rerender(<HelpSafety />);
  expect(screen.queryByRole("dialog")).toBeNull();
  session.loading = false;
  view.rerender(<HelpSafety />);
  click("Report a concern");
  expect(screen.queryByDisplayValue("IH-12345")).toBeNull();
  expect(screen.queryByDisplayValue("Confidential details")).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("TC-REL-004-A preserves the original reference on a lost reply and retries with the original key", async () => {
  send.mockRejectedValueOnce(new Error("lost reply")).mockResolvedValueOnce(Response.json({ ...receipt, status: "in_review" }));
  render(<HelpSafety />);
  click("Report a concern");
  edit("Member ID", "IH-12345");
  edit("What are you reporting?", "job");
  expect((screen.getByLabelText("Job ID") as HTMLInputElement).value).toBe("");
  edit("Job ID", id);
  edit("What happened?", "threat");
  click("Send report");
  await screen.findByText(SAFETY_COPY.uncertain);
  for (const field of ["What are you reporting?", "Job ID", "What happened?", "Details (optional)"]) {
    expect((screen.getByLabelText(field) as HTMLInputElement).disabled).toBe(true);
  }
  click("Retry report");
  await screen.findByText(receipt.id);
  expect(screen.getByRole("heading", { name: "Review in progress" })).toBeTruthy();
  expect(screen.queryByText("Report received")).toBeNull();
  const [first, retry] = send.mock.calls.map(([, options]) => options);
  expect(first.body).toBe(retry.body);
  expect(first.headers.get("Idempotency-Key")).toBeTruthy();
  expect(first.headers.get("Idempotency-Key")).toBe(retry.headers.get("Idempotency-Key"));
});

it.each([
  ["received", "Received"],
  ["in_review", "Review in progress"],
  ["escalated", "Escalated"],
  ["closed", "Closed"],
])("TC-HLP-004-A shows the %s status separately from the submission date and clears it on close", async (status, label) => {
  send.mockResolvedValueOnce(Response.json({ items: [{ ...receipt, status }], nextCursor: null }));
  render(<HelpSafety />);
  click("My reports");
  await screen.findByText(receipt.id);
  expect(screen.getByText(label)).toBeTruthy();
  expect(screen.getByText("Submitted").querySelector("time")?.dateTime).toBe(receipt.createdAt);
  expect(screen.getByText(SAFETY_COPY.historyHint)).toBeTruthy();
  click("Close");
  expect(screen.queryByText(label)).toBeNull();
  expect(screen.queryByText(receipt.id)).toBeNull();
});

it("TC-HLP-004-A rejects a whole page with private or unknown fields and can retry safely", async () => {
  const other = { ...receipt, id };
  send.mockResolvedValueOnce(Response.json({ items: [receipt, { ...other, staffName: "private" }], nextCursor: "older" }))
    .mockResolvedValueOnce(Response.json({ items: [receipt, { ...other, status: "private" }], nextCursor: null }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...receipt, status: "closed" }], nextCursor: null }));
  render(<HelpSafety />);
  click("My reports");
  for (let attempt = 0; attempt < 2; attempt++) {
    await screen.findByText("We couldn’t load your reports. Try again.");
    expect(screen.queryByText(/private/)).toBeNull();
    expect(screen.queryByText(id)).toBeNull();
    expect(screen.queryByText(receipt.id)).toBeNull();
    expect(screen.queryByRole("button", { name: "Older reports" })).toBeNull();
    click("Retry");
  }
  await screen.findByText("Closed");
  expect(screen.getByText(receipt.id)).toBeTruthy();
});

it("TC-HLP-004-A reloads the latest status for the same reference when My reports reopens", async () => {
  send.mockResolvedValueOnce(Response.json({ items: [receipt], nextCursor: null }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...receipt, status: "in_review" }], nextCursor: null }));
  render(<HelpSafety />);
  click("My reports");
  await screen.findByText("Received");
  expect(screen.getByText(receipt.id)).toBeTruthy();
  click("Close");
  click("My reports");
  expect(screen.queryByText("Received")).toBeNull();
  await screen.findByText("Review in progress");
  expect(screen.getByText(receipt.id)).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(2);
});

it("TC-HLP-004-A waits for opt-in, replaces each window, retries and recovers an expired page", async () => {
  send.mockResolvedValueOnce(Response.json({ items: [receipt], nextCursor: "older" }))
    .mockResolvedValueOnce(Response.json({ message: "internal secret" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...receipt, id }], nextCursor: "last" }))
    .mockResolvedValueOnce(Response.json({ message: "internal secret" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
  render(<HelpSafety />);
  expect(send).not.toHaveBeenCalled();
  click("My reports");
  await screen.findByText(receipt.id);
  expect(screen.getByText("Received")).toBeTruthy();
  click("Older reports");
  await screen.findByText("We couldn’t load your reports. Try again.");
  expect(screen.queryByText(receipt.id)).toBeNull();
  expect(screen.queryByText("internal secret")).toBeNull();
  click("Retry");
  await screen.findByText(id);
  click("Older reports");
  await screen.findByText(/page has expired/);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  click("Latest reports");
  await screen.findByText("No reports yet.");
  expect(screen.queryByText(id)).toBeNull();
  expect(send.mock.calls.map(([url, options]) => {
    expect(url).toBe("/api/member/safety/reports");
    expect(options.method).toBe("GET");
    expect(options.cache).toBe("no-store");
    expect(options.headers.get(CONFIRMED_LOGIN_HEADER)).toBe(marker);
    expect(options.headers.has("Authorization")).toBe(false);
    return options.headers.get("X-Report-Cursor");
  })).toEqual([null, "older", "older", "last", null]);
  click("Close");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("TC-HLP-004-A aborts a closed history and ignores late receipts after a hosted login change", async () => {
  let finish!: (value: Response) => void;
  send.mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
  render(<HelpSafety />);
  click("My reports");
  expect(screen.getByText("Loading reports…")).toBeTruthy();
  click("Close");
  expect(send.mock.calls[0][1].signal.aborted).toBe(true);
  click("My reports");
  document.cookie = WEB_SESSION_MARKER + "=" + "b".repeat(43);
  finish(Response.json({ items: [{ ...receipt, status: "closed" }], nextCursor: null }));
  await screen.findByText("Sign-in changed");
  expect(screen.queryByText(receipt.id)).toBeNull();
  expect(screen.queryByText("Closed")).toBeNull();
});

it("TC-HLP-004-A clears a visible bearer receipt on tab replacement and closes the history on sign-out", async () => {
  session.hostedLogin = null;
  session.accessToken = "first";
  writeAccessToken("first");
  send.mockResolvedValueOnce(Response.json({ items: [{ ...receipt, status: "escalated" }], nextCursor: "older" }));
  const view = render(<HelpSafety />);
  click("My reports");
  await screen.findByText(receipt.id);
  expect(screen.getByText("Escalated")).toBeTruthy();
  const [url, options] = send.mock.calls[0];
  expect(url.endsWith("/api/safety/reports")).toBe(true);
  expect(options.headers.get("Authorization")).toBe("Bearer first");
  expect(options.headers.has(CONFIRMED_LOGIN_HEADER)).toBe(false);
  writeAccessToken("second");
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: SESSION_CHANGE })); });
  expect(screen.getByText("Sign-in changed")).toBeTruthy();
  expect(screen.queryByText(receipt.id)).toBeNull();
  expect(screen.queryByText("Escalated")).toBeNull();
  session.accessToken = "";
  view.rerender(<HelpSafety />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Safety reports")).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});
