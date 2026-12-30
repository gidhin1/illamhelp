import { expect, test } from "@playwright/test";
import { freshStaffCode } from "../utils/staff-code";
import { checkBounds, labelFor } from "./navigation-layout";

test("TC-LNG-004-C staff navigation keeps full names and leaves the final control reachable",
  async ({ page, baseURL }, info) => {
    info.setTimeout(90_000);
    const { app, sample } = info.project.metadata;
    if (app !== "admin" || !baseURL || new URL(baseURL).hostname !== "127.0.0.1") throw new Error("Use the isolated admin build");
    const label = labelFor(sample);
    const { E2E_ADMIN_USERNAME: username, E2E_ADMIN_PASSWORD: password, ILLAMHELP_STAFF_FIXTURE_ID: id } = process.env;
    if (!username || !password || !/^[a-f0-9]{64}$/.test(id ?? "")) throw new Error("Missing disposable staff fixture");
    await page.goto("/auth/login");
    await page.getByLabel(/Username or email/).fill(username);
    await page.getByLabel(/Password/).fill(password);
    await page.getByLabel(/Authenticator code/).fill(await freshStaffCode());
    await page.getByRole("button", { name: label("Sign in") }).click();
    const nav = page.getByRole("navigation", { name: label("Admin navigation") });
    const signOut = nav.getByRole("button", { name: label("Sign out") });
    await nav.getByRole("link", { name: label("Audit contact sharing") }).click();
    await expect(page).toHaveURL(/\/audit$/);

    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      for (const width of [1440, 768, 320]) {
        const mobile = width === 320;
        await page.setViewportSize({ width, height: mobile ? 812 : 960 });
        await expect(nav).toBeVisible();
        await expect(nav).toHaveCSS("direction", sample === "rtl" ? "rtl" : "ltr");
        await expect(page.getByRole("link", { name: label("Skip to content") })).toHaveAttribute("href", "#main-content");
        await page.evaluate(() => document.fonts.ready);
        if (width === 768) {
          await checkBounds(nav);
          await expect(nav.getByRole("link", { name: label("Audit contact sharing") })).toHaveAttribute("aria-current", "page");
          await signOut.click({ trial: true });
          continue;
        }
        for (const [name, href, short, heading, action, screen] of [
          ["Dashboard", "/", "Dashboard", "Review work", "Retry dashboard", "dashboard"],
          ["Moderation", "/moderation", "Moderation", "Review photos and videos", "Refresh queue", "moderation"],
          ["Verifications", "/verifications", "Verification", "Review verification requests", "Refresh queue", "verifications"],
          ["Audit contact sharing", "/audit", "Audit", "Contact sharing and account activity", "Search", "audit"]
        ]) {
          // The desktop brand also links home. Select the actual tab by its text.
          const link = nav.getByRole("link", { name: label(name) }).filter({ hasText: label(mobile ? short : name) });
          await expect(link).toHaveAttribute("href", href);
          await link.click();
          const main = page.getByRole("main");
          await expect(main.getByRole("heading", { level: 1, name: label(heading) })).toBeVisible();
          await expect(link).toHaveAttribute("aria-current", "page");
          const control = main.getByRole("button", { name: label(action) });
          if (screen === "audit") {
            await expect(control).toBeDisabled();
            await expect(main.getByText(label("Search member activity"))).toBeVisible();
          } else {
            await expect(control).toBeEnabled();
            if (screen === "dashboard") {
              const queue = main.locator('a[href="/moderation"]');
              await expect(queue).toHaveCount(1);
              await expect(queue).toHaveAccessibleName(label("Open moderation queue"));
              await expect(queue).toBeVisible();
              await expect(main.getByRole("alert")).toHaveCount(1);
              await expect(main.getByTestId("dashboard-pending-count")).toHaveCount(0);
              await expect(main.getByTestId("dashboard-pending-list")).toHaveCount(0);
              await expect(main.getByText(label("No pending media reviews"))).toHaveCount(0);
            }
            if (screen === "verifications") {
              await expect(main.getByText(label("No verification requests"))).toBeVisible();
            }
            if (screen === "moderation") {
              await expect(main.getByText(label("Couldn’t load the queue. Try again."))).toBeVisible();
              await expect(main.getByTestId("moderation-process-pending")).toBeDisabled();
              await expect(main.getByTestId("moderation-queue-search")).toHaveAccessibleDescription(label("Member or media ID"));
            }
          }
          await page.evaluate(() => { window.scrollTo({ top: 0, behavior: "instant" }); });
          await checkBounds(main);
          // Native select controls can crop their display value without
          // increasing the box's scrollWidth. Never print the actual value.
          const clipped = await main.locator("select").evaluateAll(controls => {
            const ctx = document.createElement("canvas").getContext("2d")!;
            return controls.flatMap((el, index) => {
              const select = el as HTMLSelectElement;
              if (!select.clientWidth) return [];
              const css = getComputedStyle(select);
              ctx.font = [css.fontWeight, css.fontSize, css.fontFamily].join(" ");
              const width = ctx.measureText(select.selectedOptions[0].text).width;
              const space = select.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
              return width > space + 1 ? [index] : [];
            });
          });
          expect(clipped, `Selected queue labels must fit at ${width}px on ${screen}`).toEqual([]);
          await page.screenshot({
            path: info.outputPath(`staff-${screen}-${colorScheme}-${width}.png`),
            animations: "disabled", mask: [nav.locator("bdi")]
          });
        }
        await expect(signOut).toHaveText(label("Sign out"));
        await checkBounds(nav);
        if (mobile) {
          if (sample === "english") {
            const split = await nav.locator("a span").evaluateAll(labels => labels
              .filter(label => label.clientHeight > parseFloat(getComputedStyle(label).lineHeight) + 1)
              .map(label => label.textContent));
            expect(split, "Single-word tab labels must fit on one line").toEqual([]);
          }
          await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
          const gap = await nav.evaluate(root => root.getBoundingClientRect().top -
            document.querySelector("main")!.getBoundingClientRect().bottom);
          expect(gap, "The bottom bar must reserve the height of its wrapped labels").toBeGreaterThanOrEqual(-1);
        } else {
          await expect(nav.getByText(label("Admin"))).toBeVisible();
          for (const name of ["Privacy", "Terms", "FAQ", "Help"]) {
            await nav.getByRole("link", { name: label(name) }).click({ trial: true });
          }
        }
        await signOut.click({ trial: true });
        await page.screenshot({
          path: info.outputPath(`staff-navigation-${colorScheme}-${width}.png`),
          animations: "disabled", mask: [nav.locator("bdi")]
        });
      }
    }
    await signOut.click();
    await expect(nav).toHaveCount(0);
    await expect(page.getByRole("heading", { name: label("Sign in required") })).toBeVisible();
  });
