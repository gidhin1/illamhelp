// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { staffAudit } from "@illamhelp/shared-types/messages/staffAudit";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { ApiRequestError, fetchMemberTimeline, formatDate, formatUiError, type AdminTimelineResponse } from "@/lib/api";
import AuditPage from "./page";

// Exercise the real audit screen and both table layouts with a synthetic set
// of labels. Session checks and resource validation have separate coverage.
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/RequireAdminSession", () => ({
  RequireAdminSession: ({ children }: { children: ReactNode }) => children
}));
vi.mock("@/components/session/SessionProvider", () => ({ useSession: () => ({ accessToken: "fixture" }) }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), fetchMemberTimeline: vi.fn()
}));
vi.mock("@illamhelp/shared-types/messages/staffAudit", async original => {
  const { staffAudit: copy } = await original<typeof import("@illamhelp/shared-types/messages/staffAudit")>();
  return {
    staffAudit: {
      ...copy, title: "اختبار ⟦Activity⟧", approved: "⟦decision⟧", alternatePhone: "⟦backup number⟧",
      expired: "⟦ended⟧", both: "⟦combined⟧", olderEvents: "⟦previous events⟧"
    }
  };
});

const date = "2026-12-20T09:00:00Z";
const timeline: AdminTimelineResponse = {
  member: { userId: "subject", publicUserId: "case_123", role: "both", createdAt: date, updatedAt: date },
  limit: 100, nextAccessRequestsCursor: null, nextConsentGrantsCursor: null, nextAuditEventsCursor: "next",
  accessRequests: Array.from({ length: 5 }, (_, index) => ({
    id: String(index), ownerUserId: "case_123", requesterUserId: "other_" + index,
    requestedFields: [index ? "email" : "alternate_phone"], status: index ? "pending" : "approved",
    purpose: "Repair घर " + index, createdAt: date, resolvedAt: null
  })),
  consentGrants: [{
    id: "grant", ownerUserId: "case_123", granteeUserId: "other_0", grantedFields: ["phone"],
    status: "expired", purpose: "Repair", grantedAt: date, expiresAt: date, revokedAt: null,
    revokeReason: "private note"
  }],
  auditEvents: Array.from({ length: 10 }, (_, index) => ({
    id: String(index), actorUserId: "other_0", targetUserId: "case_123", eventType: "member_timeline_viewed",
    metadata: { notes: "private note" }, purpose: null, createdAt: date
  }))
};
const fetchTimeline = vi.mocked(fetchMemberTimeline);
let host: HTMLDivElement;
let root: Root;

function input(selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(selector)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  host.dir = "rtl";
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<AuditPage />));
  input('[data-testid="timeline-member-id"]', "case_123");
  fetchTimeline.mockResolvedValueOnce(timeline);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="timeline-search"]')!.click());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  fetchTimeline.mockReset();
  vi.unstubAllGlobals();
});

it("TC-LNG-004-C filters visible labels and preserves audit identifiers and mixed-script evidence", () => {
  expect(fetchTimeline).toHaveBeenCalledWith("case_123", "fixture", 100);
  expect(host.querySelector("h1")?.textContent).toBe(staffAudit.title);
  expect(host.querySelector("h2 bdi")?.textContent).toBe("case_123");
  expect(host.textContent).toContain(staffAudit.both);
  expect(host.textContent).toContain(staffAudit.memberSince({ date: formatDate(date) }));
  expect(host.textContent).toContain(staffAudit.expired);
  expect(host.textContent).not.toContain("private note");
  const requests = '[data-testid="timeline-access-requests"]';
  for (const filter of [staffAudit.approved, staffAudit.alternatePhone]) {
    input(requests + ' input[type="search"]', filter);
    for (const layout of ["tbody tr", "article"]) {
      const rows = host.querySelectorAll(requests + " " + layout);
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain("Repair घर 0");
      expect(rows[0].textContent).toContain(staffAudit.requester({ memberId: "other_0" }));
    }
  }
  const events = '[data-testid="timeline-audit-events"]';
  expect(host.querySelector(events + ' bdi[dir="ltr"]')?.textContent).toBe("other_0 → case_123");
  input(events + ' input[type="search"]', "private note");
  expect(host.querySelector(events + " table")).toBeNull();
  expect(host.querySelector(events + " article")).toBeNull();
});

it("TC-SCR-047-A replaces missing member details with safe lookup instructions", async () => {
  input('[data-testid="timeline-member-id"]', "missing_member");
  fetchTimeline.mockRejectedValueOnce(new ApiRequestError("private diagnostic", 404));
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="timeline-search"]')!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(staffAudit.searchError);
  expect(host.textContent).not.toContain("private diagnostic");
  expect(host.querySelector('[data-testid="timeline-member-summary"]')).toBeNull();
  expect(host.querySelector("table, article")).toBeNull();
});

it("TC-LNG-004-C keeps paging independent of wording and clears private rows on access loss", async () => {
  const error = new ApiRequestError("private diagnostic", 403);
  fetchTimeline.mockRejectedValueOnce(error);
  const older = Array.from(host.querySelectorAll("button")).find(button => button.textContent === staffAudit.olderEvents)!;
  await act(async () => older.click());
  expect(fetchTimeline).toHaveBeenLastCalledWith("case_123", "fixture", 100, { section: "auditEvents", cursor: "next" });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(formatUiError(error, staffAudit.olderError));
  expect(host.textContent).not.toContain("private diagnostic");
  expect(host.querySelector('[data-testid="timeline-member-summary"]')).toBeNull();
  expect(host.querySelector("table, article")).toBeNull();
});

it.each([
  ["first lookup", { publicUserId: "wrong_case" }],
  ["continuation by subject", { userId: "wrong_subject" }],
  ["continuation by handle", { publicUserId: "wrong_case" }]
])("TC-SCR-047-A clears a mismatched member on %s", async (step, change) => {
  fetchTimeline.mockResolvedValueOnce({ ...timeline, member: { ...timeline.member, ...change } });
  const action = step === "first lookup"
    ? host.querySelector<HTMLButtonElement>('[data-testid="timeline-search"]')!
    : Array.from(host.querySelectorAll("button")).find(button => button.textContent === staffAudit.olderEvents)!;
  await act(async () => action.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(staffTools.memberChanged);
  expect(host.textContent).not.toContain("wrong_case");
  expect(host.querySelector('[data-testid="timeline-member-summary"], table, article')).toBeNull();
});

it("TC-SCR-047-A accepts case-insensitive public handles and exact subject UUIDs", async () => {
  const userId = "b4c14571-01a4-4aa6-a9ae-d6e3dfc686de";
  for (const lookup of ["  CASE_123 ", userId.toUpperCase()]) {
    input('[data-testid="timeline-member-id"]', lookup);
    fetchTimeline.mockResolvedValueOnce({ ...timeline, member: { ...timeline.member, userId } });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="timeline-search"]')!.click());
    expect(host.querySelector("h2 bdi")?.textContent).toBe(timeline.member.publicUserId);
  }
});
