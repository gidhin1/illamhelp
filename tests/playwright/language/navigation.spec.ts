import { expect, test, type Locator } from "@playwright/test";

import { openForm } from "./form-layout";
import { checkBounds, labelFor } from "./navigation-layout";

test("TC-LNG-004-C member navigation keeps destinations, list titles and theme keys", async ({ page }, info) => {
  const label = labelFor(info.project.metadata.sample);
  const mobile = info.project.use.isMobile;
  await openForm(page, info, "/auth/login");
  await expect(page.getByRole("link", { name: label("Skip to content") })).toHaveAttribute("href", "#main-content");
  const nav = page.getByRole("navigation", { name: label("Navigation") });
  const links = async (root: Locator, routes: Record<string, string>) => {
    for (const [name, href] of Object.entries(routes)) {
      const link = root.getByRole("link", { name: label(name) });
      await expect(link).toHaveAttribute("href", href);
      await expect(link).toHaveText(label(name));
      await link.click({ trial: true });
    }
  };
  const account = { "Sign in": "/auth/login", "Create account": "/auth/register" };
  const tabs = { Home: "/", Privacy: "/consent", Profile: "/profile" };
  const more = { People: "/connections", Alerts: "/notifications", Verify: "/verification" };
  await expect(nav).toHaveCSS("direction", info.project.metadata.sample === "rtl" ? "rtl" : "ltr");
  if (!mobile) {
    const sidebar = page.getByRole("complementary");
    await links(nav, { ...tabs, ...more, Discover: "/jobs/discover" });
    await links(sidebar, account);
    await checkBounds(sidebar);
    await page.screenshot({ path: info.outputPath("member-navigation.png"), animations: "disabled" });
    await page.setViewportSize({ width: 768, height: 680 });
    for (const name of ["Discover", ...Object.keys(account)]) {
      await sidebar.getByRole("link", { name: label(name) }).click({ trial: true });
    }
    await checkBounds(sidebar);
    return;
  }
  await links(nav, { ...tabs, Jobs: "/jobs/discover" });
  await checkBounds(nav);
  const menuButton = page.getByRole("button", { name: label("Open navigation menu") });
  await menuButton.click();
  const drawer = page.getByRole("dialog", { name: label("Navigation menu") });
  const jobs = drawer.getByRole("button", { name: label("Jobs") });
  await expect(jobs).toHaveAttribute("aria-expanded", "false");
  await expect(jobs.locator(".mobile-drawer-link-chevron")).toHaveCSS("transform",
    info.project.metadata.sample === "rtl" ? "matrix(-1, 0, 0, 1, 0, 0)" : "none");
  await jobs.click();
  await expect(jobs).toHaveAttribute("aria-expanded", "true");
  await links(drawer, {
    ...more, Discover: "/jobs/discover", "Posted by me": "/jobs/posted",
    "Assigned to me": "/jobs/assigned", "My applications": "/jobs/applications",
    Settings: "/settings", Help: "/help", ...account
  });
  await checkBounds(drawer);
  const system = drawer.getByRole("button", { name: label("System") });
  await expect(system).toHaveAttribute("aria-pressed", "true");
  await system.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("member-navigation.png"), animations: "disabled" });
  const nextTheme = info.project.use.colorScheme === "light" ? "dark" : "light";
  const switchTheme = drawer.getByRole("button", { name: label(nextTheme === "light" ? "Light" : "Dark") });
  await switchTheme.click();
  await expect(switchTheme).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-theme", nextTheme);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", nextTheme);
  await menuButton.click();
  await expect(switchTheme).toHaveAttribute("aria-pressed", "true");
  await jobs.click();
  await drawer.getByRole("link", { name: label("Posted by me") }).click();
  await expect(page).toHaveURL(/\/jobs\/posted$/);
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("banner").getByText(label("My Jobs"))).toBeVisible();
  await menuButton.click();
  await expect(drawer.locator('a[aria-current="page"]')).toHaveAccessibleName(label("Posted by me"));
});
