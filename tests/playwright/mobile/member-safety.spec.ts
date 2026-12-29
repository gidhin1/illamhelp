import { randomUUID } from "node:crypto";
import { devices, expect, test, webkit, type Page } from "@playwright/test";
import { makeUser, UUID_PATTERN } from "../utils/flow-helpers";
import { completeMobileRegistration, openRegister } from "../utils/mobile-registration";

// Keep even synthetic receipt references out of video, screenshots and traces.
test.use({ trace: "off", screenshot: "off", video: "off" });

async function signUpAndOpenHelp(page: Page) {
  await openRegister(page);
  await page.getByTestId("auth-open-faq").click();
  await page.getByTestId("legal-tab-help").click();
  await expect(page.getByTestId("help-report")).toHaveCount(0);
  await expect(page.getByTestId("help-my-reports")).toHaveCount(0);
  const close = page.getByRole("button", { name: "Close", exact: true });
  await close.click();
  // The sliding policy dialog keeps focus until it unmounts on WebKit.
  await expect(close).toHaveCount(0);
  await completeMobileRegistration(page, makeUser("both"), { tap: true });
  await page.getByTestId("app-drawer-toggle").click();
  await page.getByTestId("drawer-nav-help").click();
  await expect(page.getByTestId("app-drawer-scrim")).toHaveCount(0);
  await expect(page.getByTestId("help-report")).toBeVisible();
}

async function fileByReference(page: Page, subject: string) {
  await page.getByTestId("help-report").click();
  await page.getByTestId(`safety-subject-${subject}`).click();
  // A saved reference must work even when no target can be opened.
  const target = subject === "member" ? "removed-member" : randomUUID();
  await page.getByTestId("safety-subject-id").fill(`  ${target}  `);
  await page.getByTestId("safety-reason-other").click();
  await page.getByTestId("safety-details").fill("Synthetic private note");
  await page.getByTestId("safety-submit").click();
  const receipt = page.getByTestId("safety-reference");
  await expect(page.getByTestId("help-safety")).toContainText(
    "Report received. Find your case reference and status in Help under My reports.");
  // A collapsed form can leave the reference above the scroll viewport.
  await expect(receipt).toBeInViewport({ ratio: 1 });
  await expect(receipt).toHaveText(UUID_PATTERN);
  const reference = await receipt.innerText();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(receipt).toHaveCount(0);
  return reference;
}

for (const device of ["Pixel 7", "iPhone 14"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`TC-HLP-004-A TC-SUP-002-A Expo private reporting on ${device} in ${colorScheme}`, async ({ browser, baseURL }) => {
      test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
        ![baseURL, process.env.PW_MOBILE_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1"),
        "Only run with disposable accounts on isolated loopback services.");
      test.setTimeout(90_000);
      const safari = device === "iPhone 14" ? await webkit.launch({ headless: true }) : null;
      const page = await (safari ?? browser).newPage({ ...devices[device], baseURL, colorScheme });
      try {
        const requests: string[] = [];
        page.on("request", req => {
          const url = new URL(req.url());
          if (url.pathname.startsWith("/api/safety/reports")) {
            requests.push(url.pathname === "/api/safety/reports" && !url.search ? req.method() : "unexpected URL");
          }
        });
        await signUpAndOpenHelp(page);
        const reports = page.getByTestId("help-my-reports");
        const history = page.getByTestId("safety-history");
        expect(requests).toEqual([]);
        await reports.click();
        await expect(history).toContainText("No reports yet.");
        await page.getByTestId("safety-history-close").click();
        await page.getByTestId("help-report").click();
        await page.getByTestId("safety-subject-id").fill("wrong@id");
        await page.getByTestId("safety-reason-other").click();
        await expect(page.getByTestId("safety-submit")).toBeDisabled();
        await expect(page.getByTestId("help-safety")).toContainText("3 to 64");
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        expect(requests).toEqual(["GET"]);

        const paging = device === "Pixel 7" && colorScheme === "light";
        const targets = paging ? ["interaction", "member", "job", "media", "interaction", "job"] : ["interaction"];
        const references: string[] = [];
        for (const subject of targets) references.push(await fileByReference(page, subject));
        expect(new Set(references).size).toBe(targets.length);
        await reports.click();
        const rows = history.getByText(UUID_PATTERN);
        const statuses = history.getByText("Received", { exact: true });
        await expect(rows).toHaveCount(Math.min(5, targets.length));
        await expect(history.getByText(/^Submitted /)).toHaveCount(Math.min(5, targets.length));
        await expect(statuses).toHaveCount(Math.min(5, targets.length));
        await expect(history).not.toContainText("Synthetic private note");
        await expect(history).not.toContainText("removed-member");
        expect((await rows.first().innerText()) === references.at(-1)).toBe(true);
        expect(await history.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        if (paging) {
          await page.getByTestId("safety-older").click();
          await expect(rows).toHaveCount(1);
          await expect(statuses).toHaveCount(1);
          expect((await rows.first().innerText()) === references[0]).toBe(true);
          await page.getByTestId("safety-latest").click();
          await expect(rows).toHaveCount(5);
          await expect(statuses).toHaveCount(5);
          expect((await rows.first().innerText()) === references.at(-1)).toBe(true);
        }
        await page.getByTestId("safety-history-close").click();
        await page.getByTestId("legal-tab-faq").click();
        await page.getByTestId("legal-tab-help").click();
        await expect(reports).toBeVisible();
        await expect(history).toHaveCount(0);
        expect(requests).toEqual(["GET", ...targets.map(() => "POST"), "GET", ...(paging ? ["GET", "GET"] : [])]);
      } finally {
        await page.close();
        await safari?.close();
      }
    });
  }
}
