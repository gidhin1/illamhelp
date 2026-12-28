import { expect, test } from "@playwright/test";
import { freshStaffCode } from "../utils/staff-code";
import { checkBounds, labelFor } from "./navigation-layout";

test("TC-LNG-004-C staff navigation keeps full names and leaves the final control reachable",
  async ({ page, baseURL }, info) => {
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
        for (const [name, href, short] of [
          ["Dashboard", "/", "Dashboard"], ["Moderation", "/moderation", "Moderation"],
          ["Verifications", "/verifications", "Verification"], ["Audit contact sharing", "/audit", "Audit"]
        ]) {
          // The desktop brand also links home. Select the actual tab by its text.
          const link = nav.getByRole("link", { name: label(name) }).filter({ hasText: label(mobile ? short : name) });
          await expect(link).toHaveAttribute("href", href);
          if (href === "/audit") await expect(link).toHaveAttribute("aria-current", "page");
          await link.click({ trial: true });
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
