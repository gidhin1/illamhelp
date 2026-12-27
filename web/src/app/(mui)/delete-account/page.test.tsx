// @vitest-environment jsdom
import { deletion } from "@illamhelp/shared-types/messages/deletion";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { hostedSession, WEB_SESSION_MARKER } from "@/lib/member-session";
import { clearAccessToken, SESSION_CHANGE, writeAccessToken } from "@/components/session/session-storage";
import DeleteAccountPage from "./page";

const currentDeletion = { ...deletion };
const hostedHandle = hostedSession("a".repeat(43));

const session = vi.hoisted(() => ({ finish: vi.fn(), marker: "a".repeat(43), direct: "" }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({
    accessToken: session.direct || hostedHandle, hostedLogin: session.direct ? null : session.marker,
    finishAccountDeletion: session.finish
  })
}));

afterEach(() => {
  cleanup();
  Object.assign(deletion, currentDeletion);
  vi.restoreAllMocks();
  session.direct = "";
  clearAccessToken();
  localStorage.clear();
  document.cookie = WEB_SESSION_MARKER + "=; max-age=0";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(["DELETE", "D"])(
  "TC-SES-007-A refuses a new login using the same access cookie after typing %s", async text => {
    session.direct = "same-access";
    writeAccessToken(session.direct);
    localStorage.setItem(SESSION_CHANGE, "first");
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    render(<DeleteAccountPage />);
    const field = screen.getByLabelText("Type DELETE to confirm");
    fireEvent.change(field, { target: { value: text } });
    // Another tab signed in, but this page hasn't received the storage event.
    localStorage.setItem(SESSION_CHANGE, "second");
    if (text !== "DELETE") fireEvent.change(field, { target: { value: "DELETE" } });
    fireEvent.click(screen.getByRole("button", { name: "Permanently delete account" }));
    expect(send).not.toHaveBeenCalled();
    await screen.findByRole("button", { name: "Reload account" });
    expect(session.finish).not.toHaveBeenCalled();
  }
);

it.each(["rotated", "new login", "new signal"])(
  "TC-SES-007-A applies an accepted receipt only to the submitted password login (%s)", async state => {
    const token = (sid: string, sequence: number) =>
      `header.${btoa(JSON.stringify({ sub: "member", sid, iss: "issuer", sequence }))}.signature`;
    session.direct = token("original", 1);
    writeAccessToken(session.direct);
    localStorage.setItem(SESSION_CHANGE, "first");
    let complete!: (reply: Response) => void;
    const delayed = new Promise<Response>(resolve => { complete = resolve; });
    const send = vi.fn(() => delayed);
    vi.stubGlobal("fetch", send);
    render(<DeleteAccountPage />);
    fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
    fireEvent.click(screen.getByRole("button", { name: "Permanently delete account" }));
    expect(send).toHaveBeenCalledTimes(1);
    const next = token(state === "new login" ? "other" : "original", 2);
    if (state === "new signal") localStorage.setItem(SESSION_CHANGE, "second");
    writeAccessToken(next);
    complete(Response.json({ accepted: true }));
    if (state === "rotated") {
      await screen.findByText(/Account deletion requested/);
      expect(session.finish).toHaveBeenCalledExactlyOnceWith(next);
    } else {
      await screen.findByRole("button", { name: "Reload account" });
      expect(session.finish).not.toHaveBeenCalled();
    }
  }
);

it.each(["unchanged", "replaced", "signed out"])("TC-SES-005-B handles a delayed receipt after the login is %s", async state => {
  document.cookie = WEB_SESSION_MARKER + "=" + session.marker;
  let complete!: (reply: Response) => void;
  const delayed = new Promise<Response>(resolve => { complete = resolve; });
  const send = vi.fn(() => delayed);
  vi.stubGlobal("fetch", send);
  render(<DeleteAccountPage />);
  fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete account" }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("/api/member/auth/account-deletion", expect.objectContaining({
    method: "POST", body: JSON.stringify({ text: "DELETE" })
  }));
  if (state === "replaced") document.cookie = WEB_SESSION_MARKER + "=" + "b".repeat(43);
  if (state === "signed out") document.cookie = WEB_SESSION_MARKER + "=; max-age=0";
  complete(Response.json({ accepted: true }));
  if (state === "unchanged") {
    await screen.findByText(/Account deletion requested/);
    expect(session.finish).toHaveBeenCalledExactlyOnceWith(hostedHandle);
  } else {
    await screen.findByRole("button", { name: "Reload account" });
    expect(screen.queryByText(/Account deletion requested/)).toBeNull();
    expect(session.finish).not.toHaveBeenCalled();
  }
});

it.each(["absent", "blank", "stale"] as const)(
  "TC-LNG-004-E hides the deletion form when its confirmation is %s", state => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    if (state === "absent") Reflect.deleteProperty(deletion, "confirm");
    else Object.assign(deletion, { confirm: state === "blank" ? " " : "private-marker" });
    render(<DeleteAccountPage />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/private-marker/)).toBeNull();
    expect(screen.getByText(/Account deletion unavailable/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeDefined();
    expect(send).not.toHaveBeenCalled();
    expect(session.finish).not.toHaveBeenCalled();
  }
);

it("TC-LNG-004-E discards a typed confirmation if the deletion terms change before submitting", async () => {
  document.cookie = WEB_SESSION_MARKER + "=" + session.marker;
  const send = vi.fn().mockResolvedValueOnce(Response.json({ accepted: true }));
  vi.stubGlobal("fetch", send);
  const warn = vi.spyOn(console, "warn");
  const error = vi.spyOn(console, "error");
  const page = render(<DeleteAccountPage />);
  fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
  const submit = screen.getByRole("button", { name: "Permanently delete account" });
  Object.assign(deletion, { webSummary: "private-marker" });
  fireEvent.click(submit);
  expect(screen.getByText(/Account deletion unavailable/)).toBeDefined();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(send).not.toHaveBeenCalled();
  expect(session.finish).not.toHaveBeenCalled();
  expect(JSON.stringify([warn.mock.calls, error.mock.calls])).not.toContain("private-marker");

  Object.assign(deletion, currentDeletion);
  page.rerender(<DeleteAccountPage />);
  expect(screen.queryByRole("textbox")).toBeNull();
  page.unmount();
  render(<DeleteAccountPage />);
  const field = screen.getByLabelText<HTMLInputElement>("Type DELETE to confirm");
  expect(field.value).toBe("");
  fireEvent.change(field, { target: { value: "DELETE" } });
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete account" }));
  await screen.findByText(/Account deletion requested/);
  expect(send).toHaveBeenCalledTimes(1);
  expect(session.finish).toHaveBeenCalledExactlyOnceWith(hostedHandle);
});
