// @vitest-environment jsdom
import type { ReactNode } from "react";
import { memberCommands } from "@illamhelp/shared-types";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ConsentPage from "./page";

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ accessToken: "access", user: { userId: "owner", publicUserId: "me" } })
}));

const first = {
  id: "one", requesterUserId: "sam", ownerUserId: "me", connectionId: "first", status: "pending",
  requestedFields: ["phone"], purpose: "Plan a visit", createdAt: "2026-12-01T00:00:00Z", resolvedAt: null
};
const purpose = "Deliver  to Cafe\u0301";
const second = {
  ...first, id: "two", requesterUserId: "ada", connectionId: "next", requestedFields: ["phone", "email"],
  purpose: "\uFEFF " + purpose + "\u00a0"
};

afterEach(() => {
  cleanup();
  memberCommands.clear();
  vi.unstubAllGlobals();
});

function show(requests = [first, second]) {
  const submit = vi.fn<(url: string, body: unknown) => Response>();
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    if (options.method === "POST") return submit(path, JSON.parse(String(options.body)));
    const items = path.endsWith("/consent/requests") ? requests : path.endsWith("/people/accepted")
      ? [{ id: "first", userAId: "me", userBId: "sam", displayName: "Sam", status: "accepted" }] : [];
    return Response.json({ items, nextCursor: null });
  });
  render(<ConsentPage />);
  return submit;
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

it("TC-CON-002-A approves only the selected request's read-only purpose, with a fresh field and expiry selection", async () => {
  const submit = show();
  submit.mockReturnValue(Response.json({ id: "share", accessRequestId: second.id, status: "active", purpose }));
  click(/^Requests to you/);
  const [a, b] = await screen.findAllByRole("article");
  fireEvent.click(within(a).getByRole("button", { name: "Review details" }));
  fireEvent.change(screen.getByLabelText(/Access end date/), { target: { value: "2090-05-01T18:31" } });
  fireEvent.click(within(b).getByRole("button", { name: "Review details" }));
  expect(within(a).queryByText("Share selected details")).toBeNull();
  expect(within(b).getByText(/Deliver/).textContent).toBe(purpose);
  expect(within(b).getByText(/ask them to send a new request/)).toBeTruthy();
  expect(within(b).queryByRole("textbox")).toBeNull();
  expect((screen.getByLabelText(/Access end date/) as HTMLInputElement).value).toBe("");
  fireEvent.click(screen.getByRole("checkbox", { name: "Phone number" }));
  click("Share selected details");
  await screen.findByText("Contact details shared.");
  expect(submit).toHaveBeenCalledExactlyOnceWith("/api/consent/two/grant", { grantedFields: ["email"], purpose });
  expect(screen.queryByText(/Deliver/)).toBeNull();
});

it.each([
  [409, "CONSENT_PURPOSE_MISMATCH", /purpose didn’t match.*send a new request/],
  [409, "COMMAND_SUPERSEDED", /This request has changed/],
  [403, "ACCESS_DENIED", /This request has changed/]
] as const)("TC-CON-002-A dismisses stale approval on %s %s and requires a fresh review", async (status, code, message) => {
  const requests = [first];
  const submit = show(requests);
  submit.mockImplementation(() => {
    requests[0] = second;
    return Response.json({ code, message: "private detail" }, { status });
  });
  click(/^Requests to you/);
  fireEvent.click(await screen.findByRole("button", { name: "Review details" }));
  click("Share selected details");
  await screen.findByText(message);
  await screen.findByText(/Deliver/);
  expect(screen.queryByText(/Plan a visit|private detail|Contact details shared/)).toBeNull();
  expect(screen.queryByText("Share selected details")).toBeNull();
  expect(submit).toHaveBeenCalledOnce();
});

it("TC-CON-002-A cannot approve a missing purpose", async () => {
  const submit = show([{ ...first, purpose: "   " }]);
  click(/^Requests to you/);
  fireEvent.click(await screen.findByRole("button", { name: "Review details" }));
  expect(screen.getByText("Purpose unavailable.")).toBeTruthy();
  const button = screen.getByRole("button", { name: "Share selected details" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.submit(button.form!);
  expect(submit).not.toHaveBeenCalled();
});

it("TC-CON-001-A keeps the reason editable when requesting details", async () => {
  const submit = show([]);
  submit.mockReturnValue(Response.json({ ...first, requesterUserId: "me", ownerUserId: "sam", purpose }));
  click(/^Request details/);
  await screen.findByRole("option", { name: /Sam/ });
  fireEvent.change(screen.getByLabelText("Who"), { target: { value: "first" } });
  fireEvent.change(screen.getByLabelText("Why"), { target: { value: " " + purpose + " " } });
  click("Request contact details");
  await screen.findByText("Contact request sent.");
  expect(submit).toHaveBeenCalledExactlyOnceWith("/api/consent/request-access", {
    ownerUserId: "sam", connectionId: "first", requestedFields: ["phone"], purpose
  });
});
