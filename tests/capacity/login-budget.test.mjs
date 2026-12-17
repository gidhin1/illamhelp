import assert from "node:assert/strict";
import test from "node:test";
import { loginUrl, measureScripts, verdict } from "./login-budget.mjs";

const page = loginUrl("http://127.0.0.1:3100");
const app = "/_next/static/chunks/app.js";
const vendor = "/_next/static/chunks/vendor.js";
const entry = (path, decodedBodySize, responseStatus = 200) => ({
  name: new URL(path, page).href, decodedBodySize, encodedBodySize: 31, transferSize: 362, responseStatus
});

test("TC-UXQ-009-A uses the numeric median of five complete runs, inclusive at 632005", () => {
  const totals = [999_000, 98_000, 632_005, 1_010_000, 600_000];
  assert.deepEqual(verdict(totals), { limit: 632_005, median: 632_005, passed: true });
  totals[2]++;
  assert.deepEqual(verdict(totals), { limit: 632_005, median: 632_006, passed: false });
  for (const partial of [totals.slice(1), [...totals, 4], [1, 2, 3, 4, 0], [1, 2, 3, 4, NaN]]) {
    assert.throws(() => verdict(partial), /five complete/);
  }
});

test("TC-UXQ-009-A counts only initial decoded JS and deduplicates preloads and duplicate timings", () => {
  const signed = vendor + "?temporary=value";
  const refs = [app, new URL(app, page).href, signed, "/_next/static/chunks/theme.css", "/other.js"];
  const timings = [entry(app, 120), entry(app, 120), entry(signed, 400), entry("/_next/static/chunks/late.js", 215)];
  assert.deepEqual(measureScripts(page, refs, timings), {
    scripts: [{ url: app, decodedBodySize: 120 }, { url: vendor, decodedBodySize: 400 }],
    total: 520
  });
});

test("TC-UXQ-009-A rejects missing, mismatched, failed or ambiguous timings instead of undercounting", () => {
  assert.throws(() => measureScripts(page, [], []), /no executable/);
  for (const extra of [[], [entry(vendor + "?other=1", 4)], [entry(vendor, 0)], [entry(vendor, undefined)],
    [entry(vendor, 100, 404)], [entry(vendor, 10), entry(vendor, 11)]]) {
    assert.throws(() => measureScripts(page, [app, vendor], [entry(app, 2), ...extra]), /script timing/);
  }
});

test("TC-UXQ-009-A prevents measuring or retaining a private URL", () => {
  for (const invalid of ["https://example.com", "http://localhost/path", "http://user@localhost", "http://localhost/?query"]) {
    assert.throws(() => loginUrl(invalid), /loopback origin/);
  }
  assert.throws(() => measureScripts(page, ["https://example.com" + app], []), /asset origin/);
});
