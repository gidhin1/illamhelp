// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { hostedSession, WEB_SESSION_MARKER } from "@/lib/member-session";
import { clearAccessToken, SESSION_CHANGE, writeAccessToken } from "@/components/session/session-storage";
import DeleteAccountPage from "./page";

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
