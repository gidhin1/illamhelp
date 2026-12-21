import { expect, it } from "vitest";
import { parseAnalyticsConsent } from "../src/analytics";

const receipt = { analytics: "granted", ads: "denied", updatedAt: "2026-12-21T12:34:56.123Z" };
const unset = { analytics: "denied", ads: "denied", updatedAt: "" };

it("TC-DAT-005-A restores only the choice and UTC timestamp, never extra fields", () => {
  expect(parseAnalyticsConsent(JSON.stringify({ ...receipt, extra: "private" }))).toEqual(receipt);
  const refusal = { ...receipt, analytics: "denied", updatedAt: "2026-12-21T12:34:56Z" };
  expect(parseAnalyticsConsent(JSON.stringify(refusal))).toEqual(refusal);
});

it("TC-ANA-001-A asks again after missing, malformed or contradictory stored choices", () => {
  for (const value of [undefined, null, "", "{", "null", "[]", "{}", '{"analytics":"granted"}']) {
    expect(parseAnalyticsConsent(value)).toEqual(unset);
  }
  for (const patch of [
    { updatedAt: undefined }, { updatedAt: "" }, { updatedAt: 1 }, { updatedAt: "2026-02-31T12:34:56Z" },
    { updatedAt: "invalid" }, { updatedAt: "2026-12-21" }, { analytics: true }, { analytics: "unknown" },
    { ads: undefined }, { ads: "granted" }
  ]) {
    expect(parseAnalyticsConsent(JSON.stringify({ ...receipt, ...patch }))).toEqual(unset);
  }
});
