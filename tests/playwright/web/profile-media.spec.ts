import path from "node:path";

import { expect, Page, test } from "@playwright/test";

import { registerByUi, makeUser, parseMemberId, waitForSuccessMessage } from "../utils/flow-helpers";

const serviceProofImage = path.join(
  process.cwd(),
  "tests",
  "playwright",
  "fixtures",
  "service-proof-sink.png"
);
const commonsValveImage = path.join(
  process.cwd(),
  "tests",
  "playwright",
  "fixtures",
  "commons-plumbing-valve.jpg"
);
const commonsPlumberImage = path.join(
  process.cwd(),
  "tests",
  "playwright",
  "fixtures",
  "commons-plumber-under-sink.jpg"
);
const serviceProofVideo = path.join(
  process.cwd(),
  "tests",
  "playwright",
  "fixtures",
  "service-proof-video.mp4"
);
const sampleVideo = path.join(
  process.cwd(),
  "tests",
  "playwright",
  "fixtures",
  "sample-video-640x360.mp4"
);

async function clickMainNav(page: Page, label: string): Promise<void> {
  await page
    .getByRole("link", { name: new RegExp(`\\b${label}\\b`, "i") })
    .first()
    .click();
}

test("web profile page updates profile and uploads media", async ({ page }) => {
  await registerByUi(page, makeUser("seeker"));

  await clickMainNav(page, "Profile");
  const memberIdText = (await page.getByTestId("profile-user-id").textContent()) ?? "";
  const memberId = parseMemberId(memberIdText, "profile media owner id");
  expect(memberId.length).toBeGreaterThan(2);

  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
  await expect(page.getByText(/Verification documents stay private/i)).toBeVisible();

  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await page.getByLabel("City").fill("Kochi");
  await page.getByLabel("Area").fill("Kakkanad");
  await page.getByLabel("Services you offer").fill("plumber, electrician");
  await page.getByTestId("profile-phone-input").fill("+919812345678");
  await page.getByRole("button", { name: "Save profile" }).click();
  await waitForSuccessMessage(page, "Profile updated.");

  await page
    .getByLabel("Choose photos or videos")
    .setInputFiles([serviceProofImage, commonsValveImage, commonsPlumberImage, serviceProofVideo, sampleVideo]);
  await expect(page.getByTestId("profile-media-upload-selected")).toContainText("5 selected files");
  await expect(page.getByTestId("profile-media-upload-selected")).toContainText("3 photos");
  await expect(page.getByTestId("profile-media-upload-selected")).toContainText("2 videos");
  await expect(page.getByText("service-proof-sink.png").first()).toBeVisible();
  await expect(page.getByText("commons-plumbing-valve.jpg").first()).toBeVisible();
  await expect(page.getByText("commons-plumber-under-sink.jpg").first()).toBeVisible();
  await expect(page.getByText("service-proof-video.mp4").first()).toBeVisible();
  await expect(page.getByText("sample-video-640x360.mp4").first()).toBeVisible();
  await page.getByRole("button", { name: "Upload 5 files" }).click();
  await waitForSuccessMessage(page, "5 profile files uploaded for review.");
  await expect(page.getByTestId("profile-media-upload-pending")).toContainText(/Photo|Video/);
  await expect(page.getByTestId("profile-media-upload-pending")).toContainText(/uploaded|scanning|ai reviewed|human review pending/i);

  await page.getByText("Preview a member’s approved media", { exact: true }).click();
  await page.getByTestId("profile-public-owner-input").fill(memberId);
  await page.getByTestId("profile-public-load-button").click();
  await expect(page.getByTestId("profile-public-media-grid-empty").getByText("Approved profile photos and videos will appear here.")).toBeVisible();
});
