import { describe, expect, it } from "vitest";
import { registration } from "../src/messages/registration";
import { registrationFailure, registrationProblem } from "../src/registration";

const input = {
  firstName: "മീര", lastName: "", username: "m.9", email: "member@example.test",
  phone: "", password: "a".repeat(6) + "A4", legalAccepted: true
};

describe("TC-LNG-004-E direct registration", () => {
  it.each([3, 40, 41, 64])("TC-IDN-004-A accepts a %i-character member ID including punctuation at the edges", length => {
    const username = " ." + "A".repeat(length - 2) + "- ";
    expect(registrationProblem({ ...input, username })).toBeNull();
  });

  it("accepts trimmed names, the shared ID range and optional fields", () => {
    expect(registrationProblem(input)).toBeNull();
    expect(registrationProblem({
      ...input, firstName: "आशा", lastName: " S ", email: " member@example.test ",
      username: "Z".repeat(61) + ".-_", phone: " +91 12345 67890 ",
      password: input.password + " ".repeat(120)
    })).toBeNull();
  });

  it.each([
    ["firstName", " a ", "firstNameError"], ["firstName", "a".repeat(81), "firstNameError"],
    ["lastName", "a".repeat(81), "lastNameError"], ["username", "xx", "memberIdError"],
    ["username", "x".repeat(65), "memberIdError"], ["username", "name@example", "memberIdError"],
    ["username", "member id", "memberIdError"], ["username", "member/id", "memberIdError"],
    ["username", "मीरा", "memberIdError"], ["username", "abK", "memberIdError"],
    ["email", "bad@@example.test", "emailError"], ["email", "a".repeat(113) + "@ex.test", "emailError"],
    ["email", "a..b@example.test", "emailError"], ["email", "member@bad..domain", "emailError"],
    ["email", "member@-bad.test", "emailError"], ["email", "a".repeat(65) + "@b.test", "emailError"],
    ["phone", "++123456", "phoneError"], ["phone", "1234567", "phoneError"],
    ["phone", "1".repeat(21), "phoneError"], ["password", "a".repeat(7) + "B", "passwordError"],
    ["password", "A".repeat(7) + "3", "passwordError"], ["password", "a".repeat(7) + "3", "passwordError"],
    ["password", input.password.slice(1), "passwordError"],
    ["password", input.password + "x".repeat(121), "passwordError"],
    ["password", input.password + "\n", "passwordError"], ["legalAccepted", false, "acceptError"]
  ] as const)("returns the field message key for %s (%#)", (field, value, expected) => {
    const result = registrationProblem({ ...input, [field]: value });
    expect(result).toBe(expected);
    expect(registration[expected]).toBeTruthy();
  });

  it.each([
    [400, undefined, "checkDetails"], [409, undefined, "conflict"], [429, undefined, "rateLimited"],
    [503, "REGISTRATION_UNCONFIRMED", "unconfirmed"], [409, "REGISTRATION_UNCONFIRMED", "unconfirmed"],
    [undefined, undefined, "unconfirmed"], [502, "private-marker", "unconfirmed"]
  ] as const)("maps failures to safe recovery instructions (%#)", (status, code, expected) => {
    expect(registrationFailure(status, code)).toBe(expected);
    expect(registration[expected]).not.toContain("private-marker");
  });
});
