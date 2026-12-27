import { describe, expect, it } from "vitest";
import { signInFailure } from "../src/sign-in";
import { identity } from "../src/messages/identity";

describe("TC-LNG-004-E direct sign-in feedback", () => {
  it.each([
    [400, undefined, "invalidCredentials"],
    [401, undefined, "invalidCredentials"],
    [422, undefined, "invalidCredentials"],
    [429, "RATE_LIMITED", "rateLimited"],
    [403, "REGISTRATION_INCOMPLETE", "incomplete"],
    [403, "unknown", "signInError"],
    [408, undefined, "signInError"],
    [503, "REGISTRATION_INCOMPLETE", "signInError"],
    [500, "RATE_LIMITED", "signInError"]
  ] as const)("selects safe wording for %i and %s", (status, code, key) => {
    for (const statusKey of ["status", "statusCode"]) {
      const failure = Object.assign(new Error("private-marker"), { [statusKey]: status, code });
      expect(signInFailure(failure)).toBe(key);
      expect(identity[signInFailure(failure)]).not.toContain("private-marker");
    }
  });

  it("never converts unauthenticated exception text to a credential diagnosis", () => {
    for (const failure of [new Error("Invalid credentials"), "private-marker", { status: 401 }, null]) {
      expect(signInFailure(failure)).toBe("signInError");
    }
  });
});
