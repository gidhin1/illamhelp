import { expect, type Page, type TestInfo } from "@playwright/test";
import { declineMemberAnalytics } from "../utils/flow-helpers";

export async function openForm(page: Page, info: TestInfo, path: string) {
  const { app, sample } = info.project.metadata;
  await page.goto(path);
  if (app === "web") await declineMemberAnalytics(page);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", String(info.project.use.colorScheme));
  await expect(html).toHaveAttribute("lang", sample === "rtl" ? "ur-IN" : sample === "english" ? "en" : "en-IN");
  const main = page.getByRole("main");
  await expect(main).toHaveCSS("direction", sample === "rtl" ? "rtl" : "ltr");
  const heading = sample === "english" ? /^(Sign in|Create account)$/ : sample === "rtl" ? /^اختبار ⟦/ : /ø+⟧$/;
  await expect(main.getByRole("heading", { name: heading }).first()).toBeVisible();
  if (sample !== "english") {
    const marker = sample === "rtl" ? "اختبار ⟦" : "ø⟧";
    await expect(main.getByRole("textbox").first()).toHaveAccessibleName(new RegExp(marker));
    await expect(main.getByRole("button").filter({ hasText: marker }).first()).toBeVisible();
  }
  return main;
}

async function captureForm(page: Page, info: TestInfo) {
  // A full-page image alone can put a fixed navigation bar across a field.
  // Keep the virtual pointer off the controls and inspect overlapping views.
  await page.mouse.move(0, 0);
  const fields = page.locator("main form input:not([type=checkbox]):not([type=hidden])");
  const count = (await fields.all()).length;
  expect(count).toBeGreaterThan(0);
  const visible = new Set<number>();
  const { height, end } = await page.evaluate(() => ({
    height: innerHeight,
    end: Math.max(0, document.documentElement.scrollHeight - innerHeight)
  }));
  const steps = Math.ceil(end / (height / 2));
  for (let step = 0; step <= steps; step++) {
    await page.evaluate(top => window.scrollTo({ top, behavior: "instant" }), Math.min(end, step * height / 2));
    if (step === 0) {
      await page.screenshot({ path: info.outputPath("validation.png"), fullPage: true, animations: "disabled" });
    }
    if (steps > 0) {
      await page.screenshot({ path: info.outputPath(`view-${step}.png`), animations: "disabled" });
    }
    const exposed = await fields.evaluateAll(inputs => inputs.flatMap((input, index) => {
      const rect = input.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > innerHeight) return [];
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === input ? [index] : [];
    }));
    for (const index of exposed) visible.add(index);
  }
  expect(visible.size, "Each field must be reachable in at least one viewport").toBe(count);
}

export async function checkLayout(page: Page, info: TestInfo) {
  await page.evaluate(() => document.fonts.ready);
  const main = page.getByRole("main");
  // Capture only the empty, synthetic forms. No account, password or MFA code is used.
  for (const field of await page.locator("input:not([type=checkbox]):not([type=hidden])").all()) {
    await expect(field).toHaveValue("");
  }
  await captureForm(page, info);
  const failures = await main.evaluate(root => {
    const issues = new Set<string>();
    const viewport = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > viewport + 1) issues.add("page overflows");
    for (const element of root.querySelectorAll<HTMLElement>("h1,h2,p,a,button,label,input,[role=alert],span")) {
      // Ignore empty decorative spans such as the checkbox ripple, but check controls and their text.
      if (element.tagName === "SPAN" && !element.textContent?.trim()) continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || !element.getClientRects().length) continue;
      const description = element.tagName + " " + element.textContent?.trim().slice(0, 38);
      if (rect.left < -1 || rect.right > viewport + 1) issues.add(description + " outside viewport");
      if (element.clientWidth && element.scrollWidth > element.clientWidth + 1) issues.add(description + " too wide");
      if (element.clientHeight && element.scrollHeight > element.clientHeight + 1) issues.add(description + " too tall");
    }
    return [...issues];
  });
  expect(failures).toEqual([]);
  // A fixed bottom bar can cover a control even if all of its own text fits.
  for (const action of await main.locator("form button, form a").all()) {
    if (await action.isEnabled()) await action.click({ trial: true });
  }
}
