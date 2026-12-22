import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 320, height: 740 }, locale: "en-IN" });

for (const theme of ["light", "dark"] as const) {
  test("Compact sign-in and FAQ hints fit in " + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    for (const [route, name] of [["/auth/login", "Username or email"], ["/faq", "Search questions"]]) {
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const input = page.getByLabel(name, { exact: true });
      await expect(input).toBeVisible();
      const fit = await input.evaluate(async (field: HTMLInputElement) => {
        await document.fonts.ready;
        const style = getComputedStyle(field);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
        const width = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return field.placeholder.length > 0 && context.measureText(field.placeholder).width <= width;
      });
      expect(fit).toBe(true);
    }
  });

  test("Compact header identifies the brand once in " + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    for (const path of ["/auth/login", "/auth/register", "/delete-account"]) {
      await page.goto(path);
      const header = page.getByRole("banner");
      await expect(header).toBeVisible();
      await expect(header.getByText("IllamHelp", { exact: true })).toHaveCount(1);
    }
  });

  test("Signed-out Discover actions clear the bottom navigation in " + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/jobs/discover");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
    await expect(main.getByRole("button", { name: "Refresh jobs" })).toHaveCount(0);
    await expect(main.getByRole("navigation", { name: "Job workspace sections" })).toHaveCount(0);
    const bar = page.getByRole("navigation").filter({ has: page.getByText("Home", { exact: true }) });
    await expect(bar).toBeVisible();
    for (const name of ["Sign in", "Create account"]) {
      const action = main.getByRole("link", { name, exact: true });
      await expect(action).toBeInViewport({ ratio: 1 });
      const [link, nav] = await Promise.all([action.boundingBox(), bar.boundingBox()]);
      expect(link!.y + link!.height).toBeLessThanOrEqual(nav!.y);
    }
  });
}
