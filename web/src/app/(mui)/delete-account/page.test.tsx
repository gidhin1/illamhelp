// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { hostedSession, WEB_SESSION_MARKER } from "@/lib/member-session";
import DeleteAccountPage from "./page";

const hostedHandle = hostedSession("a".repeat(43));

const session = vi.hoisted(() => ({ finish: vi.fn(), marker: "a".repeat(43) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: hostedHandle, hostedLogin: session.marker, finishAccountDeletion: session.finish })
}));

afterEach(() => {
  cleanup();
  document.cookie = WEB_SESSION_MARKER + "=; max-age=0";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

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
