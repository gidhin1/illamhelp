import { localOrigin, requireLocalPage } from "../utils/email-verification";
import { freshStaffCode } from "../utils/staff-code";
import { adminOrigin } from "../utils/audit-origins";
import { expect, test } from '@playwright/test';

test('authenticated admin displays at phone and desktop widths', async ({ page }, testInfo) => {
  test.skip(process.env.PW_MIGRATION_ADMIN !== 'true', 'Requires the local E2E admin fixture');
  test.setTimeout(90000);
  const username = process.env.E2E_ADMIN_USERNAME;
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!username || !password) throw new Error('Missing local E2E admin credentials');

  const origin = localOrigin(adminOrigin);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/auth/login`);
  requireLocalPage(page, origin);
  await page.getByLabel('Username or email').fill(username);
  requireLocalPage(page, origin);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const code = await freshStaffCode();
  requireLocalPage(page, origin);
  await page.getByLabel("Authenticator code").fill(code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review work' })).toBeVisible();

  // Staff sessions belong to the signed-in tab, including across full reloads.
  const other = await page.context().newPage();
  try {
    await other.goto(origin + '/verifications');
    await expect(other.getByRole('heading', { name: 'Sign in required' })).toBeVisible();
    await expect(other.getByTestId('verification-review-panel')).toHaveCount(0);
  } finally {
    await other.close();
  }

  const routes = [
    ['/', 'Review work'],
    ['/audit', 'Contact sharing and account activity'],
    ['/moderation', 'Review photos and videos'],
    ['/verifications', 'Review verification requests'],
    ['/safety', 'Contact your administrator to check your staff access.'],
  ];
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      for (const [route, heading] of routes) {
        await page.goto(origin + route);
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
        if (process.env.PW_CAPTURE_DISPLAY === "true") await page.screenshot({
          path: testInfo.outputPath(`${route.slice(1) || 'dashboard'}-${width}-${colorScheme}.png`),
          fullPage: true,
        });
      }
    }
  }
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in required' })).toBeVisible();
  expect(errors).toEqual([]);
});
