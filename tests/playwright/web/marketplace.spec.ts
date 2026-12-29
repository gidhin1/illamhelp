import { expect, test, type Page } from "@playwright/test";
import { localOrigin, requireLocalServices } from "../utils/email-verification";
import { registerAuditMember } from "../utils/flow-helpers";

test.use({ trace: "off", screenshot: "off", video: "off" });
test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true", "Requires disposable signups with local email verification.");

async function checkRequest(page: Page, profile: string, gallery: string, label: string, message: string) {
  await page.bringToFront();
  await page.goto(profile);
  await expect(page.getByText(gallery, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Send connection request", exact: true }).click();
  await expect(page.getByRole("button", { name: label, exact: true })).toBeDisabled();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

for (const width of [1366, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`TC-PPL-006-A TC-PPL-007-A TC-SCR-030-A public profile invitation and media access • ${width}px • ${colorScheme}`,
      async ({ page: sender, browser }) => {
        test.setTimeout(90_000);
        requireLocalServices();
        const origin = localOrigin(process.env.PW_WEB_BASE_URL!);
        const recipient = await browser.newPage();
        try {
          for (const page of [sender, recipient]) {
            await page.setViewportSize({ width, height: 844 });
            await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
          }
          const first = await registerAuditMember(sender, origin);
          const second = await registerAuditMember(recipient, origin);
          for (const page of [sender, recipient]) {
            await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
          }

          const firstProfile = origin + "/profile/" + encodeURIComponent(first.username);
          const secondProfile = origin + "/profile/" + encodeURIComponent(second.username);
          const privateGallery = "Connect with this member to see their approved photos and videos.";
          await checkRequest(sender, secondProfile, privateGallery, "Request pending", "Your connection request is pending.");
          await checkRequest(recipient, firstProfile, privateGallery, "Request received",
            "This member has already invited you to connect.");
          await recipient.goto(origin + "/connections");
          await recipient.getByRole("button", { name: "Accept request", exact: true }).click();
          await expect(recipient.getByText("Connection accepted.", { exact: true })).toBeVisible();
          // Refresh access without submitting another invitation or leaving the profile.
          await sender.bringToFront();
          await sender.getByRole("button", { name: "Retry loading media" }).click();
          await expect(sender.getByTestId("discovered-profile-media-grid-empty")).toBeVisible();
          await expect(sender.getByRole("button", { name: "Retry loading media" })).toHaveCount(0);
          await checkRequest(sender, secondProfile, "No approved profile photos or videos are visible to you.",
            "Connected", "You’re already connected.");

          await sender.goto(origin + "/profile");
          await expect(sender.getByTestId("profile-approved-media-grid-empty")).toBeVisible();
          await expect(sender.getByTestId("profile-public-media-grid-empty")).toHaveCount(0);
          await sender.getByText("Preview a member’s approved media", { exact: true }).click();
          await sender.getByTestId("profile-public-owner-input").fill(second.username);
          await sender.getByTestId("profile-public-load-button").click();
          await expect(sender.getByTestId("profile-public-media-grid-empty")).toBeVisible();
        } finally {
          await recipient.close();
        }
      });
  }
}
