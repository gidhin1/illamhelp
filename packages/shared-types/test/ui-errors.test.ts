import { describe, expect, it } from "vitest";
import { identity } from "../src/messages/identity";
import { formatUiError, mustRecheckMutation, safeResponseMessage } from "../src/ui-errors";

describe("TC-INT-004-A safe error translation", () => {
  const fallback = "Check the queue.";
  it("TC-LNG-004-E never returns unchecked sign-in wording to other screens", () => {
    const original = identity.incomplete;
    const failure = Object.assign(new Error("PRIVATE"), { statusCode: 403, code: "REGISTRATION_INCOMPLETE" });
    try {
      for (const changed of ["PRIVATE", undefined]) {
        Object.assign(identity, { incomplete: changed });
        expect(formatUiError(failure, fallback)).toBe(fallback);
        expect(formatUiError(new Error("Invalid credentials"), fallback)).toBe(fallback);
        expect(formatUiError(new Error("Too many authentication attempts. Try again shortly."), fallback)).toBe(fallback);
      }
    } finally {
      Object.assign(identity, { incomplete: original });
    }
    expect(formatUiError(failure, fallback)).toBe(original);
  });
  it("TC-SES-007-A gives safe guidance without claiming remote logout succeeded", () => {
    const failure = (statusCode: number, code: string) => Object.assign(new Error("PRIVATE"), { statusCode, code });
    expect(formatUiError(failure(503, "REFRESH_UNCONFIRMED"), fallback))
      .toBe("We couldn’t renew your session. Sign in again.");
    expect(formatUiError(failure(503, "LOGOUT_UNCONFIRMED"), fallback))
      .toBe("We couldn’t confirm sign-out with the sign-in service.");
    expect(formatUiError(failure(503, "SERVICE_BUSY"), fallback)).toBe(fallback);
    expect(formatUiError(failure(500, "REFRESH_UNCONFIRMED"), fallback)).toBe(fallback);
  });
  it("TC-IDN-009-A distinguishes uncertain registration, incomplete setup and an existing account", () => {
    const failure = (statusCode: number, code: string) => Object.assign(new Error("PRIVATE"), { statusCode, code });
    expect(formatUiError(failure(503, "REGISTRATION_UNCONFIRMED"), fallback))
      .toBe("We couldn’t confirm account setup. Try signing in. If that fails, contact support.");
    expect(formatUiError(failure(403, "REGISTRATION_INCOMPLETE"), fallback))
      .toBe("Your account setup is incomplete. Contact support for help finishing it.");
    expect(formatUiError(failure(503, "REGISTRATION_INCOMPLETE"), fallback)).toBe(fallback);
    for (const message of ["User ID or email is already registered", "Account setup changed. Sign in to check your account."]) {
      const conflict = Object.assign(new Error(safeResponseMessage({ message }, 409)), { statusCode: 409 });
      expect(formatUiError(conflict, fallback)).toMatch(/sign(ing)? in/i);
    }
  });
  it("TC-INT-004-A uses only reviewed copy when the server or an exception includes private details", () => {
    for (const message of ["", "__proto__", "PRIVATE parameter", "TypeError: PRIVATE", "Bearer PRIVATE", "constructor"]) {
      expect(formatUiError(new Error(message), fallback)).toBe(fallback);
      expect(safeResponseMessage({ message }, 400)).toBe("Request failed with 400");
    }
    expect(safeResponseMessage({ message: ["PRIVATE", null, {}] }, 422)).toBe("Request failed with 422");
    expect(safeResponseMessage({ error: "PRIVATE" }, 401)).toBe("Request failed with 401");
    expect(safeResponseMessage({ message: "Invalid credentials" }, 401)).toBe("Invalid credentials");
    expect(formatUiError(Object.assign(new Error("Invalid credentials"), { status: 503 }), fallback)).toBe(fallback);
  });

  it("uses a known code or HTTP status and never displays unknown codes", () => {
    for (const status of [{ status: 409 }, { statusCode: 409 }]) {
      const current = Object.assign(new Error("PRIVATE"), status, { code: "VERIFICATION_CURRENT" });
      expect(formatUiError(current, fallback)).toBe("Your Government ID is already approved. Refresh verification to check your status.");
      expect(mustRecheckMutation(current)).toBe(true);
    }
    expect(formatUiError(Object.assign(new Error("PRIVATE"), { status: 503, code: "VERIFICATION_CURRENT" }), fallback)).toBe(fallback);
    expect(formatUiError(Object.assign(new Error("PRIVATE"), { code: "VERIFICATION_PENDING" }), fallback)).toMatch(/already/);
    expect(formatUiError(Object.assign(new Error("PRIVATE"), { status: 403, code: "PRIVATE" }), fallback)).toMatch(/permission/);
    expect(formatUiError(Object.assign(new Error("PRIVATE"), { statusCode: 401 }), fallback)).toMatch(/Sign in/);
    expect(formatUiError(Object.assign(new Error("PRIVATE"), { statusCode: 413 }), fallback)).toMatch(/Reduce/);
    expect(formatUiError(Object.assign(new Error("PRIVATE"), { status: 429 }), fallback)).toMatch(/Wait/);
  });

  it("requires a fresh read when a write or access is uncertain", () => {
    const blocked = Object.assign(new Error(), { status: 409, code: "DELETION_ACTIVE_BOOKING" });
    expect(formatUiError(blocked, fallback)).toContain("active bookings");
    expect(mustRecheckMutation(blocked)).toBe(false);
    blocked.status = 503;
    expect(formatUiError(blocked, fallback)).toBe(fallback);
    expect(mustRecheckMutation(blocked)).toBe(true);
    for (const status of [0, 401, 403, 404, 408, 409, 412, 500, 503, 504]) {
      expect(mustRecheckMutation(Object.assign(new Error(), { status }))).toBe(true);
      expect(mustRecheckMutation(Object.assign(new Error(), { statusCode: status }))).toBe(true);
    }
    for (const status of [400, 413, 422, 429]) {
      expect(mustRecheckMutation(Object.assign(new Error(), { status }))).toBe(false);
    }
    expect(mustRecheckMutation(null)).toBe(true);
  });
});
