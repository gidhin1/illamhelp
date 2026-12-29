// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { staffSafety as copy } from "@illamhelp/shared-types/messages/staffSafety";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffToolsRecovery } from "@illamhelp/shared-types/messages/staffToolsRecovery";
import {
  ApiRequestError, assignSafetyCase, decideSafetyCase, listSafetyCases, openSafetyCase,
  type ReviewAccess, type SafetyCase, type SafetyDecision, type SafetyDetails
} from "@/lib/api";
import SafetyPage from "./page";

let operator: string;
let token: string;
let duties: ReviewAccess;
const responder = { safety: true, safetyLead: false, badge: false, moderation: false, verification: false, assignment: false };
const lead = { ...responder, safety: false, safetyLead: true };

vi.mock("next/navigation", () => ({ usePathname: () => "/safety" }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({
    reviewAccess: duties, loginId: operator, accessToken: token, hasAdminAccess: true, signOut: vi.fn(),
    user: { userId: operator, publicUserId: operator, roles: ["admin"] }
  })
}));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(),
  listSafetyCases: vi.fn(), assignSafetyCase: vi.fn(), openSafetyCase: vi.fn(), decideSafetyCase: vi.fn()
}));

const item: SafetyCase = {
  id: "af36ccec-0032-4423-92aa-9afae849a72a", revision: "ee1246a8-2991-4000-8001-b6f878be43fe",
  createdAt: "2026-01-01T12:00:00Z", subjectType: "member", reason: "privacy", status: "in_review", assignee: null
};
const page = { items: [item], limit: 20, nextCursor: null };
const details = { subjectId: "private.member", details: "<b>Unverified</b> https://untrusted.invalid/marker" };
const original = { ...copy };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  duties = responder;
  token = "staff-token";
  operator = "staff";
  vi.mocked(listSafetyCases).mockResolvedValue(page);
  vi.mocked(openSafetyCase).mockResolvedValue(details);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(copy, original);
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function loadQueue() {
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}

async function render() {
  await act(async () => root.render(<SafetyPage />));
  await loadQueue();
}

function button(text: string) {
  const match = [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === text);
  if (!match) throw new Error("Missing " + text);
  return match;
}

async function click(text: string) {
  await act(async () => button(text).click());
}

async function fill(name: string) {
  const input = host.querySelector<HTMLInputElement>("main input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(decision: SafetyDecision) {
  const select = host.querySelector("select")!;
  await act(async () => {
    select.value = decision;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(copy.review);
}

function expectPrivateTextGone() {
  expect(document.body.textContent).not.toContain(details.subjectId);
  expect(document.body.textContent).not.toContain(details.details);
  expect(document.querySelector("blockquote, select, [role=dialog]")).toBeNull();
}

it("refuses direct navigation for an admin with only unrelated review duties", async () => {
  duties = { ...responder, safety: false, assignment: true, badge: true, moderation: true, verification: true };
  await render();
  expect(host.textContent).toContain(staffTools.staffAccess);
  expect(host.querySelector('a[href="/safety"]')).toBeNull();
  expect(listSafetyCases).not.toHaveBeenCalled();
  expect(openSafetyCase).not.toHaveBeenCalled();
});

it("allows only explicit lead assignment, blocking self, blank, current and duplicate submissions", async () => {
  duties = lead;
  const assigned = { ...item, assignee: "existing" };
  vi.mocked(listSafetyCases).mockResolvedValueOnce({ ...page, items: [assigned] })
    .mockResolvedValue({ ...page, items: [{ ...item, assignee: "new-responder", revision: "new" }] });
  let finish!: () => void;
  vi.mocked(assignSafetyCase).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render();
  expect(listSafetyCases).toHaveBeenCalledExactlyOnceWith("assignment", token, undefined);
  expect(host.textContent).toContain("existing");
  expect(host.textContent).not.toContain(copy.open);
  expectPrivateTextGone();
  for (const name of [" ", " StAfF ", "EXISTING", "a".repeat(121)]) {
    await fill(name);
    expect(button(copy.assign).disabled).toBe(true);
  }
  await fill(" new-responder ");
  token = "rotated";
  await render();
  const submit = button(copy.assign);
  await act(async () => { submit.click(); submit.click(); });
  expect(submit.disabled).toBe(true);
  expect(assignSafetyCase).toHaveBeenCalledExactlyOnceWith(assigned, "new-responder", "rotated");
  await act(async () => finish());
  await loadQueue();
  expect(listSafetyCases).toHaveBeenLastCalledWith("assignment", "rotated", undefined);
  expect(host.textContent).toContain(copy.assigned);
  expect(host.textContent).toContain("new-responder");
  expect(openSafetyCase).not.toHaveBeenCalled();
  expect(decideSafetyCase).not.toHaveBeenCalled();
});

it("reloads current assignments after a stale revision, without replaying a transfer", async () => {
  duties = lead;
  vi.mocked(assignSafetyCase).mockRejectedValueOnce(new ApiRequestError("private-marker", 409));
  vi.mocked(listSafetyCases).mockResolvedValueOnce(page).mockResolvedValue({ ...page, items: [] });
  await render();
  await fill("new-responder");
  await click(copy.assign);
  await loadQueue();
  expect(host.textContent).toContain(staffTools.changed);
  expect(host.textContent).not.toContain("private-marker");
  expect(host.textContent).toContain(copy.empty);
  expect(assignSafetyCase).toHaveBeenCalledTimes(1);
});

it("keeps paging available when all the cases in a lead page are excluded", async () => {
  duties = lead;
  const nextCursor = "A-_0".repeat(43);
  vi.mocked(listSafetyCases).mockResolvedValueOnce({ ...page, items: [], nextCursor });
  await render();
  expect(host.textContent).not.toContain(copy.empty);
  expect(host.textContent).not.toContain(item.id);
  expect(button(copy.more).disabled).toBe(false);
  await click(copy.more);
  await loadQueue();
  expect(listSafetyCases).toHaveBeenLastCalledWith("assignment", token, nextCursor);
  expect(host.textContent).toContain(item.id);
  expect(host.textContent).not.toContain(copy.more);
});

it("pages and filters only metadata, opening a selected report explicitly as unverified plain text", async () => {
  const more = Array.from({ length: 4 }, (_, i) => ({ ...item, id: "other-" + i, revision: "rev-" + i }));
  vi.mocked(listSafetyCases).mockResolvedValueOnce({ ...page, nextCursor: "more" })
    .mockResolvedValueOnce({ ...page, items: more });
  await render();
  expect(listSafetyCases).toHaveBeenCalledExactlyOnceWith("mine", token, undefined);
  expect(host.textContent).not.toContain(copy.assign);
  expect(host.textContent).toContain(copy.privacy);
  expect(host.textContent).toContain(copy.inReview);
  expectPrivateTextGone();
  await click(copy.more);
  await loadQueue();
  expect(listSafetyCases).toHaveBeenLastCalledWith("mine", token, "more");
  await fill(details.subjectId);
  expect(host.textContent).toContain(staffTools.noMatches);
  await fill("other-2");
  expect(openSafetyCase).not.toHaveBeenCalled();
  await click(copy.open);
  expect(openSafetyCase).toHaveBeenCalledExactlyOnceWith(more[2], token);
  expect(host.textContent).toContain(copy.private);
  expect(host.textContent).toContain(details.subjectId);
  expect(host.querySelector("blockquote")?.textContent).toBe(details.details);
  expect(host.querySelector("blockquote *")).toBeNull();
  expect(button(copy.review).disabled).toBe(true);
  await choose("resolved");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("other-2");
  await click(staffTools.cancel);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(decideSafetyCase).not.toHaveBeenCalled();
  await click(staffTools.back);
  expectPrivateTextGone();
  expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("other-2");
});

it.each(["resolved", "referred", "duplicate", "insufficient_information", "escalate"] as const)(
  "requires an open report and confirmation before %s, clears details immediately and refreshes once", async decision => {
    let finish!: () => void;
    vi.mocked(decideSafetyCase).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    vi.mocked(listSafetyCases).mockResolvedValueOnce(page).mockResolvedValue({ ...page, items: [] });
    await render();
    await click(copy.open);
    await choose(decision);
    expect(decideSafetyCase).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(item.id);
    expect(dialog.textContent).toContain(decision === "escalate" ? copy.escalateEffect : copy.closeEffect);
    expect(dialog.textContent).not.toContain(details.details);
    const confirm = button(copy.confirm);
    await act(async () => { confirm.click(); confirm.click(); });
    expect(decideSafetyCase).toHaveBeenCalledExactlyOnceWith(item, decision, token);
    expectPrivateTextGone();
    expect(host.textContent).toContain(copy.saving);
    await act(async () => finish());
    await loadQueue();
    expect(listSafetyCases).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain(copy.emptyMine);
    expect(host.textContent).toContain(decision === "escalate" ? copy.escalateSuccess : copy.closed);
    expect(assignSafetyCase).not.toHaveBeenCalled();
  }
);

it.each([403, 409, 503])("discards report and confirmation on decision failure %i", async status => {
  vi.mocked(decideSafetyCase).mockRejectedValueOnce(new ApiRequestError("private-marker", status));
  vi.mocked(listSafetyCases).mockResolvedValueOnce(page).mockResolvedValue({ ...page, items: [] });
  await render();
  await click(copy.open);
  await choose("duplicate");
  await click(copy.confirm);
  await loadQueue();
  expectPrivateTextGone();
  expect(host.textContent).not.toContain("private-marker");
  expect(host.textContent).toContain(status === 403 ? staffTools.denied : status === 409 ? staffTools.changed : copy.decisionError);
  expect(decideSafetyCase).toHaveBeenCalledTimes(1);
  expect(openSafetyCase).toHaveBeenCalledTimes(1);
});

it("does not expose decisions or error text when an assignment has been revoked", async () => {
  vi.mocked(openSafetyCase).mockRejectedValueOnce(new ApiRequestError("private-marker", 403));
  vi.mocked(listSafetyCases).mockResolvedValueOnce(page).mockRejectedValueOnce(new ApiRequestError("private-marker", 403));
  await render();
  await click(copy.open);
  await loadQueue();
  expectPrivateTextGone();
  expect(host.textContent).toContain(staffTools.denied);
  expect(host.textContent).not.toContain("private-marker");
  expect(host.textContent).not.toContain(item.id);
  expect(decideSafetyCase).not.toHaveBeenCalled();
});

it("ignores a cancelled response even when the same case is opened again", async () => {
  let finish!: (value: SafetyDetails) => void;
  vi.mocked(openSafetyCase).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ subjectId: "second", details: null });
  await render();
  await click(copy.open);
  expect(host.textContent).toContain(copy.opening);
  await click(staffTools.back);
  await click(copy.open);
  await act(async () => finish(details));
  expect(host.textContent).not.toContain(details.details);
  expect(host.textContent).toContain(copy.noDetails);
  expect(host.textContent).toContain("second");
});

it("keeps the lead queue separate from a pending private read for a dual-duty operator", async () => {
  duties = { ...lead, safety: true };
  let finish!: (value: SafetyDetails) => void;
  vi.mocked(openSafetyCase).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render();
  await click(copy.open);
  await click(copy.assignment);
  await loadQueue();
  await act(async () => finish(details));
  expectPrivateTextGone();
  expect(listSafetyCases).toHaveBeenLastCalledWith("assignment", token, undefined);
  expect(host.textContent).toContain(copy.responder);
});

it.each(["operator", "duty", "wording", "hidden"])("drops an open confirmation after %s changes", async change => {
  await render();
  await click(copy.open);
  await choose("resolved");
  if (change === "wording") {
    Object.assign(copy, { closeEffect: "changed" });
    await click(copy.confirm);
    expect(host.textContent).toContain(staffToolsRecovery.title);
  } else if (change === "hidden") {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  } else {
    if (change === "operator") operator = "replacement";
    else duties = lead;
    await render();
  }
  expectPrivateTextGone();
  expect(decideSafetyCase).not.toHaveBeenCalled();
});

it("locks the queue switch while a dual-duty operator saves and restores it after success or failure", async () => {
  duties = { ...lead, safety: true };
  let finish!: () => void;
  let fail!: (error: Error) => void;
  vi.mocked(decideSafetyCase).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  vi.mocked(assignSafetyCase).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await render();
  await click(copy.open);
  await choose("resolved");
  await click(copy.confirm);
  expect(button(copy.assignment).disabled).toBe(true);
  await click(copy.assignment);
  await loadQueue();
  expect(listSafetyCases).toHaveBeenCalledTimes(1);
  expectPrivateTextGone();
  await act(async () => finish());
  await loadQueue();
  expect(host.textContent).toContain(copy.closed);
  expect(button(copy.assignment).disabled).toBe(false);
  await click(copy.assignment);
  await loadQueue();
  await fill("other-responder");
  await click(copy.assign);
  expect(button(copy.mine).disabled).toBe(true);
  await click(copy.mine);
  await loadQueue();
  expect(listSafetyCases).toHaveBeenLastCalledWith("assignment", token, undefined);
  await act(async () => fail(new Error("private-marker")));
  await loadQueue();
  expect(host.textContent).toContain(copy.assignError);
  expect(button(copy.mine).disabled).toBe(false);
  await click(copy.mine);
  await loadQueue();
  expect(listSafetyCases).toHaveBeenLastCalledWith("mine", token, undefined);
  expect(decideSafetyCase).toHaveBeenCalledTimes(1);
  expect(assignSafetyCase).toHaveBeenCalledTimes(1);
});

it.each(["operator", "duty"])("isolates a pending save across a change of %s", async change => {
  duties = { ...lead, safety: true };
  let finish!: () => void;
  vi.mocked(decideSafetyCase).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render();
  await click(copy.open);
  await choose("escalate");
  await click(copy.confirm);
  expect(button(copy.assignment).disabled).toBe(true);
  if (change === "operator") operator = "replacement";
  else duties = { ...duties, badge: true };
  await render();
  expect(button(copy.assignment).disabled).toBe(false);
  expect(host.textContent).not.toContain(copy.saving);
  await click(copy.assignment);
  await loadQueue();
  await act(async () => finish());
  await loadQueue();
  expect(host.textContent).not.toContain(copy.escalateSuccess);
  expect(listSafetyCases).toHaveBeenLastCalledWith("assignment", token, undefined);
  expect(button(copy.mine).disabled).toBe(false);
});
