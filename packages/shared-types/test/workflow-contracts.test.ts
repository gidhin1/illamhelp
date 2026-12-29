import { describe, expect, it } from "vitest";
import { alertCategory, alertDestination, alertPageChanged } from "../src/alerts-ui";
import { bookingConflict, bookingControls, revokeRemainingMs } from "../src/booking-ui";
import { jobBooking } from "../src/messages/jobBooking";
import { jobDetails } from "../src/messages/jobDetails";
import {
  contactApprovalPurpose, contactChangeMessage, contactRequestStatusLabel, contactShareStatus,
  formatContactDecisionTime, formatShareEnd, validateStopSharingReason
} from "../src/contact-sharing";
import { validateApplicationMessage } from "../src/job-application";
import { canEmailLegalContact, filterFaqEntries, legalSectionId } from "../src/legal-ui";
import { formatUiError } from "../src/ui-errors";
import {
  checkedVerification, checkVerificationUpload, toggleVerificationDocument, verificationDocumentsForStatus,
  verificationDraft, verificationForm, verificationLimits, verificationStatus, verificationVideoRejection
} from "../src/verification-ui";
import { videoTooLongRejection } from "../../media-client/test/fixture";
import type { JobDto } from "../src/index";

describe("member workflow contracts", () => {
  it("TC-CON-002-A preserves the requested purpose between the trimmed UTF-16 length limits", () => {
    for (const purpose of ["A🏠", "Visit  Cafe\u0301\nTomorrow", "🏠".repeat(100)]) {
      expect(contactApprovalPurpose("\uFEFF " + purpose + "\t\u00a0")).toBe(purpose);
    }
    for (const invalid of [undefined, null, "  ", " OK ", "🏠".repeat(100) + "!"]) {
      expect(contactApprovalPurpose(invalid)).toBeNull();
    }
    const denied = Object.assign(new Error("private"), { status: 403, code: "CONSENT_PURPOSE_MISMATCH" });
    expect(contactChangeMessage(denied)).toBe(contactChangeMessage());
  });

  it("shows the effective end of sharing even when server expiry precedes the client clock", () => {
    const expiresAt = "2026-12-16 12:00:00+00";
    const revokedAt = "2026-12-16 11:00:00+00";
    const now = Date.parse("2026-12-16T11:30:00Z");
    const expiry = formatContactDecisionTime(expiresAt);
    expect(formatShareEnd({ status: "active" }, now)).toBe("No end date");
    expect(formatShareEnd({ status: "active", expiresAt }, now)).toBe(`Ends ${expiry}`);
    expect(formatShareEnd({ status: "expired", expiresAt }, now)).toBe(`Expired ${expiry}`);
    expect(formatShareEnd({ status: "active", expiresAt }, now + 1800000)).toBe(`Expired ${expiry}`);
    expect(formatShareEnd({ status: "revoked", expiresAt, revokedAt }, now)).toBe(`Stopped ${formatContactDecisionTime(revokedAt)}`);
    expect(formatShareEnd({ status: "active", expiresAt: "bad" }, now)).toBe("End date unavailable");
  });

  it("detects changed IDs, read flags and expired rows without invalidating unchanged pages", () => {
    const first = { id: "a", read: false };
    const rows = [first, { id: "b", read: true }];
    const page = { items: [first], unreadCount: 1, nextCursor: "next" };
    expect(alertPageChanged(rows, 1, page)).toBe(false);
    expect(alertPageChanged(rows, 1, { ...page, items: [{ id: "c", read: false }] })).toBe(true);
    expect(alertPageChanged(rows, 1, { ...page, items: [{ ...first, read: true }] })).toBe(true);
    expect(alertPageChanged(rows, 1, { ...page, nextCursor: null })).toBe(true);
  });

  it.each([
    ["posted", undefined, undefined, true, false],
    ["accepted", undefined, "start", true, true],
    ["in_progress", "complete", undefined, true, false],
    ["completed", "payment-done", undefined, false, false],
    ["payment_done", undefined, "payment-received", false, false],
    ["payment_received", "close", undefined, false, false],
    ["closed", undefined, undefined, false, false],
    ["cancelled", undefined, undefined, false, false],
  ] satisfies [JobDto["status"], string | undefined, string | undefined, boolean, boolean][])(
    "exposes the right actions for both participants when a booking is %s",
    (status, ownerAction, providerAction, canCancel, canRevoke) => {
      expect(bookingControls(status, "owner", 60_000)).toMatchObject({ primary: ownerAction, canCancel, canRevoke });
      expect(bookingControls(status, "provider", 60_000)).toMatchObject({ primary: providerAction, canCancel, canRevoke: false });
    }
  );

  it.each(["accepted", "in_progress", "completed", "payment_done", "payment_received"] as const)(
    "TC-APP-008-B pauses only forward actions for %s and keeps private guidance with the worker", status => {
      for (const role of ["owner", "provider"] as const) {
        const normal = bookingControls(status, role, 1000);
        const paused = bookingControls(status, role, 1000, true);
        expect(paused).toEqual({ ...normal, primary: undefined,
          next: role === "owner" ? jobBooking.pausedOwner : jobBooking.pausedWorker });
      }
      expect(jobBooking.pausedOwner).not.toMatch(/verif|document|government|ID\b/i);
      expect(jobBooking.pausedWorker).toMatch(/Verify.*Government ID/);
    }
  );

  it("TC-APP-008-A scopes booking refusals to the exact action, role, status and code", () => {
    expect(bookingConflict("assign", true, 409, "APPLICANT_NOT_ELIGIBLE", "retry")).toBe(jobDetails.applicantUnavailable);
    expect(jobDetails.applicantUnavailable).not.toMatch(/verif|document|government|ID\b/i);
    expect(bookingConflict("start", false, 409, "WORKER_VERIFICATION_REQUIRED", "retry")).toBe(jobBooking.pausedWorker);
    expect(bookingConflict("complete", true, 409, "BOOKING_REVIEW_REQUIRED", "retry")).toBe(jobBooking.pausedOwner);
    expect(bookingConflict("payment-received", false, 409, "BOOKING_REVIEW_REQUIRED", "retry")).toBe(jobBooking.pausedWorker);
    for (const action of ["cancel", "revoke", "assign", "start"] as const) {
      expect(bookingConflict(action, true, 409, "BOOKING_REVIEW_REQUIRED", "retry")).toBe("retry");
      expect(bookingConflict(action, true, 409, "WORKER_VERIFICATION_REQUIRED", "retry")).toBe("retry");
    }
    expect(bookingConflict("assign", true, 403, "APPLICANT_NOT_ELIGIBLE", "retry")).toBe("retry");
    expect(bookingConflict("start", false, 409, "private-marker", "retry")).toBe("retry");
  });

  it("expires assignment controls using server time and elapsed request time", () => {
    const window = { assignmentRevokeUntil: "2026-12-16T12:30:00+05:30", serverNow: "2026-12-16T06:59:58Z" };
    expect(revokeRemainingMs(window, 750)).toBe(1250);
    expect(bookingControls("accepted", "owner", revokeRemainingMs(window, 1999)).canRevoke).toBe(true);
    for (const elapsed of [2000, 2001, NaN, -1]) expect(revokeRemainingMs(window, elapsed)).toBe(0);
    expect(revokeRemainingMs({ ...window, serverNow: "bad" })).toBe(0);
    expect(bookingControls("accepted", "owner").canRevoke).toBe(false);
  });

  it("routes outcomes to recipient-owned lists without trusting target URLs", () => {
    for (const type of ["job_application_cancelled", "job_application_rejected"]) {
      expect(alertDestination(type, { jobId: "other" })?.href).toBe("/jobs/applications");
    }
    for (const type of ["job_payment_done", "job_booking_closed", "job_booking_completed"]) {
      expect(alertDestination(type, { href: "//external" })?.href).toBe("/jobs/assigned");
    }
    expect(alertDestination("job_payment_received", { jobId: "../other" })?.href).toBe("/jobs/posted");
  });

  it.each([["  ", true], ["  abc ", false], ["  abcd ", true], ["a".repeat(500), true], ["a".repeat(501), false]])(
    "validates trimmed job application length",
    (message, valid) => expect(validateApplicationMessage(message) === null).toBe(valid)
  );

  it("marks sharing expired at the exact deadline for both database and ISO timestamps", () => {
    const deadline = Date.parse("2026-06-14T12:00:00Z");
    for (const expiresAt of ["2026-06-14 12:00:00+00", "2026-06-14T17:30:00+05:30"]) {
      expect(contactShareStatus({ status: "active", expiresAt }, deadline - 1)).toBe("active");
      expect(contactShareStatus({ status: "active", expiresAt }, deadline)).toBe("expired");
      expect(contactShareStatus({ status: "revoked", expiresAt }, deadline)).toBe("revoked");
    }
    expect(validateStopSharingReason("  OK ")).toMatch(/3 characters/);
    expect(validateStopSharingReason("  End ")).toBeNull();
  });

  it("distinguishes a refusal from a withdrawal and shows only valid decision times", () => {
    expect(["pending", "approved", "rejected", "cancelled", "closed"].map(contactRequestStatusLabel))
      .toEqual(["Pending", "Approved", "Declined", "Withdrawn", "Closed"]);
    expect(formatContactDecisionTime(null)).toBe("");
    expect(formatContactDecisionTime("not a date")).toBe("");
    const stamp = formatContactDecisionTime("2026-06-29 14:45:12.987654+00");
    expect(stamp).toContain("2026");
    expect(stamp).toEqual(formatContactDecisionTime("2026-06-29T20:15:12.987+05:30"));
  });

  it("routes an applicant alert to its job and falls back when the job reference is missing or malformed", () => {
    expect(alertDestination("job_application_received", { jobId: "job-123" })).toMatchObject({ jobId: "job-123", href: "/jobs/job-123#job-applicants" });
    for (const jobId of [undefined, 12, " https://invalid.example", "../profile"]) {
      expect(alertDestination("job_application_received", { jobId })?.href).toBe("/jobs/posted");
    }
    expect(alertCategory("verification_rejected")).toBe("Verification");
    for (const type of ["job_booking_paused", "job_booking_resumed"]) {
      expect(alertDestination(type, { jobId: "job-123" })?.href).toBe("/jobs/job-123");
      expect(alertDestination(type, { jobId: "../private" })?.href).toBe("/jobs/posted");
    }
    expect(alertDestination("verification_withdrawn", {})?.href).toBe("/verification");
    expect(alertDestination("media_approved", {})).toBeNull();
  });

  it("TC-APP-008-A never infers eligibility or reuses proof from a historical approval", () => {
    const prior = { id: "prior", status: "approved", reviewerNotes: null, createdAt: "2026-06-10T00:00:00Z",
      documentType: "utility_bill", documentMediaIds: ["prior-id"], bookingEligible: false };
    const fresh = { id: "fresh", purpose: "verification_document", state: "approved", createdAt: "2026-06-12T00:00:00Z",
      kind: "image", fileSizeBytes: 16 };
    const recent = { ...fresh, id: "recent" };
    const files = [{ ...fresh, id: "prior-id" }, { ...fresh, id: "unrelated", createdAt: prior.createdAt }, recent, fresh];
    const draft = verificationDraft({ items: files, nextCursor: null });
    expect(checkedVerification(prior)).toBe(prior);
    for (const bookingEligible of [undefined, null, 0, "false"]) {
      expect(() => checkedVerification({ ...prior, bookingEligible } as typeof prior)).toThrow();
    }
    const renewal = verificationForm(prior, draft);
    expect(renewal).toMatchObject({ canSubmitNew: true, renewing: true, documentTypes: [["government_id", "Government ID"]],
      selected: [], choices: [{ id: "recent", checked: false }, { id: "fresh", checked: false }] });
    expect(verificationForm(prior, toggleVerificationDocument(draft, "prior-id")).canConfirm).toBe(false);
    expect(verificationForm(prior, toggleVerificationDocument(draft, "fresh")).selected).toMatchObject([{ id: "fresh" }]);
    const current = { ...prior, bookingEligible: true, documentType: "government_id" };
    expect(verificationForm(checkedVerification(current), draft).canSubmitNew).toBe(false);
    expect(() => checkedVerification({ ...prior, bookingEligible: true })).toThrow();
    for (const status of ["pending", "under_review"]) {
      expect(() => checkedVerification({ ...current, status })).toThrow();
      expect(verificationForm({ ...prior, status }, draft).canSubmitNew).toBe(false);
    }
    expect(verificationStatus("approved", false).detail).toContain("new Government ID");
    expect(verificationStatus("approved", true).detail).not.toContain("badge");
  });

  it("leaves old, incomplete, and unrelated files out of a fresh verification submission", () => {
    const file = { id: "fresh", purpose: "verification_document", state: "approved", createdAt: "2026-06-15T12:00:00Z",
      kind: "image", fileSizeBytes: 16 };
    const cutoff = "2026-06-14T12:00:00Z";
    const draft = verificationDraft({ items: [
      { ...file, id: "old", createdAt: cutoff }, { ...file, purpose: "profile" },
      { ...file, id: "ticket", state: "uploaded" }, { ...file, id: "bad", state: "rejected" }, file,
      ...[0, -1, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1].map(size => ({ ...file, id: String(size), fileSizeBytes: size }))
    ], nextCursor: null });
    const rejected = { id: "prior", status: "rejected", documentType: "government_id", bookingEligible: false,
      reviewerNotes: null, createdAt: cutoff, documentMediaIds: ["earlier"] };
    expect(verificationForm(rejected, draft).choices).toMatchObject([{ id: file.id, checked: false }]);
    expect(verificationStatus("rejected").label).toBe("Needs changes");
    expect(verificationStatus("constructor").tone).toBe("info");
  });

  it("TC-VER-003-A keeps private video feedback scoped to the latest unsubmitted document", () => {
    const video = {
      id: "private", kind: "video", purpose: "verification_document", createdAt: "2026-06-15T12:00:00Z",
      ...videoTooLongRejection
    };
    const request = { status: "rejected", createdAt: "2026-06-15 11:59:59.920112+00", documentMediaIds: ["previous"] };
    expect(verificationVideoRejection([{ ...video, id: "ticket", state: "uploaded" }, video], request))
      .toBe(video.rejectionMessage);
    for (const change of [
      { status: "approved" }, { status: "pending" }, { status: "under_review" },
      { createdAt: video.createdAt }, { createdAt: "2026-06-16T00:00:00Z" }, { createdAt: "" },
      { documentMediaIds: [video.id] }
    ]) expect(verificationVideoRejection([video], { ...request, ...change })).toBeNull();
    for (const change of [
      { purpose: "profile" }, { kind: "image" }, { state: "approved" },
      { rejectionReasonCode: "other" }, { rejectionMessage: null }
    ]) expect(verificationVideoRejection([{ ...video, ...change }], null)).toBeNull();
  });

  it("TC-VER-003-A stops private attachment lookups on cancellation, stale cursors and completed requests", async () => {
    const file = { id: "one", purpose: "verification_document", createdAt: "2026-06-15T12:00:00Z", state: "rejected" };
    const page = { items: [file], nextCursor: "cursor" };
    const request = { documentMediaIds: ["two"], status: "pending" };
    const unexpected = async () => { throw new Error("Unexpected page read"); };
    expect(await verificationDocumentsForStatus(page, null, unexpected, () => true)).toEqual([file]);
    expect(await verificationDocumentsForStatus(page, request, unexpected, () => false)).toEqual([]);
    expect(await verificationDocumentsForStatus(page, { ...request, status: "rejected" }, unexpected, () => true)).toEqual([file]);
    expect(await verificationDocumentsForStatus(page, { ...request, documentMediaIds: [file.id] }, unexpected, () => true))
      .toEqual([file]);
    await expect(verificationDocumentsForStatus(page, request, async () => page, () => true))
      .rejects.toThrow("Couldn’t confirm verification status.");
  });

  it("TC-VER-003-A requires explicit reuse even if a previous attachment appears newer than the request", () => {
    const fresh = { id: "fresh", purpose: "verification_document", state: "scanning", createdAt: "2026-06-15T12:00:00Z",
      kind: "image", fileSizeBytes: 12 };
    const previous = { ...fresh, id: "previous" };
    const rejected = { id: "prior", status: "rejected", documentType: "government_id", bookingEligible: false,
      reviewerNotes: null, documentMediaIds: ["previous"], createdAt: "2026-06-15 11:59:59.920112+00" };
    const files = [fresh, previous, previous, { ...fresh, id: "unknown", createdAt: "" }];
    const draft = verificationDraft({ items: files, nextCursor: null });
    expect(verificationForm(rejected, draft)).toMatchObject({ selected: [], choices: [
      { id: "fresh", checked: false }, { id: "previous", checked: false, label: expect.stringContaining("Last request") }
    ] });
    expect(verificationForm(rejected, toggleVerificationDocument(draft, "previous")).selected).toMatchObject([{ id: "previous" }]);
    expect(() => checkedVerification({ ...rejected, createdAt: "" })).toThrow();
    expect(() => checkVerificationUpload("fresh", fresh)).not.toThrow();
    expect(() => checkVerificationUpload("fresh", previous)).toThrow();
    expect(() => checkVerificationUpload("fresh", { ...fresh, purpose: "profile" })).toThrow();
    expect(() => checkVerificationUpload("fresh", { ...fresh, state: "uploaded" })).toThrow();
  });

  it("TC-VER-010-A checks the exact file and aggregate byte limits before confirmation", () => {
    const file = { purpose: "verification_document", state: "approved", kind: "video", createdAt: "2026-06-12T00:00:00Z" };
    const items = Array.from({ length: verificationLimits.count + 1 }, (_, index) => ({
      ...file, id: String(index), fileSizeBytes: index ? 1 : verificationLimits.bytes - verificationLimits.count + 1
    }));
    let draft = verificationDraft({ items, nextCursor: null });
    expect(verificationForm(null, draft)).toMatchObject({ selected: [], canConfirm: false });
    for (const item of items.slice(0, -1)) draft = toggleVerificationDocument(draft, item.id);
    expect(verificationForm(null, draft)).toMatchObject({ canConfirm: true, problem: null });
    const over = toggleVerificationDocument({ ...draft, confirmed: true }, items.at(-1)!.id);
    expect(over.confirmed).toBe(false);
    expect(verificationForm(null, over).canConfirm).toBe(false);
    const smaller = items.map(item => ({ ...item, fileSizeBytes: 1 }));
    expect(verificationForm(null, { ...over, items: smaller }).canConfirm).toBe(false);
    const larger = items.map((item, index) => index ? item : { ...item, fileSizeBytes: item.fileSizeBytes + 1 });
    expect(verificationForm(null, { ...draft, items: larger }).canConfirm).toBe(false);
    expect(verificationForm(null, toggleVerificationDocument({ ...draft, items: larger }, "1")).canConfirm).toBe(true);
    expect(formatUiError(Object.assign(new Error(), { statusCode: 400, code: "VERIFICATION_ATTACHMENT_LIMIT" }), ""))
      .toContain("Remove a document");
  });

  it("finds FAQ terms across the question and answer and keeps placeholder addresses inactive", () => {
    const entries = [
      { question: "Where are my documents?", answer: "Verification files stay private." },
      { question: "Where are my jobs?", answer: "Open the jobs page." },
    ];
    expect(filterFaqEntries(entries, "  DOCUMENTS   Private ")).toEqual([entries[0]]);
    expect(filterFaqEntries(entries, "missing")).toEqual([]);
    expect(filterFaqEntries(entries, "")).toEqual(entries);
    expect(legalSectionId({ title: " Access & choices ", body: [] })).toBe("access-choices");
    expect(canEmailLegalContact("support@illamhelp.example")).toBe(false);
    expect(canEmailLegalContact("support@illamhelp.example.org")).toBe(true);
  });

  it("uses recovery messages for transport failures and actionable copy for a known business error", () => {
    expect(formatUiError(new Error("Failed to fetch"), "Try again.")).toBe("Try again.");
    expect(formatUiError(new Error("Invalid credentials"), "Try again.")).toMatch(/username or email and password/);
  });
});

it("keeps a throttled appeal retryable without repeating a private transport message", async () => {
  const { mediaAppealError } = await import("../src/media-review");
  const throttled = Object.assign(new Error("a private media ID"), { statusCode: 429 });
  expect(mediaAppealError(throttled)).toContain("Wait for a review");
  expect(mediaAppealError(throttled)).not.toContain(throttled.message);
  expect(mediaAppealError(new Error("timeout"))).toBe("We couldn’t request a review. Try again.");
});
