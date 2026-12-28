import { expect, test } from "@playwright/test";
import { registerAuditMember, UUID_PATTERN } from "../utils/flow-helpers";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("TC-REL-004-A keep an offline job draft and publish it once on deliberate retry", async ({ page, context, baseURL }) => {
  test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
    ![baseURL, process.env.PW_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1"),
    "Requires disposable accounts on isolated loopback services.");
  test.setTimeout(60_000);
  const member = await registerAuditMember(page, baseURL!);
  await page.goto("/jobs/posted");
  const main = page.getByRole("main");
  const posted = main.getByRole("region", { name: "Jobs posted by me" });
  const empty = posted.getByRole("heading", { name: "No jobs posted" });
  await expect(empty).toBeVisible();

  const title = `Repair a leaking tap ${member.username.slice(-8)}`;
  const draft = [
    ["Category", "Plumbing"],
    ["Location", "Kothrud, Pune"],
    ["Public city or district (optional)", "Pune"],
    ["Title", title],
    ["Description", "Repair the kitchen tap and check the pipe below the sink."]
  ];
  for (const [label, value] of draft) await main.getByLabel(label, { exact: true }).fill(value);
  const visibility = main.getByRole("combobox", { name: "Visibility" });
  await visibility.selectOption("connections_only");
  const submit = main.getByRole("button", { name: "Post job", exact: true });
  const success = main.getByText("Job posted.", { exact: true });
  const review = main.getByRole("link", { name: "Review applicants" });
  await context.setOffline(true);
  try {
    await submit.click();
    await expect(main.getByRole("alert")).toContainText("Check your posted jobs before trying again.");
    await expect(success).toHaveCount(0);
    await expect(review).toHaveCount(0);
    await expect(submit).toBeEnabled();
  } finally {
    await context.setOffline(false);
  }

  await main.getByRole("button", { name: "Refresh jobs" }).click();
  await expect(empty).toBeVisible();
  for (const [label, value] of draft) await expect(main.getByLabel(label, { exact: true })).toHaveValue(value);
  await expect(visibility).toHaveValue("connections_only");
  await submit.click();
  await expect(success).toBeVisible();
  await expect(main.getByRole("alert")).toHaveCount(0);
  await expect(main.getByLabel("Title", { exact: true })).toHaveValue("");

  const job = posted.getByRole("link", { name: title, exact: true });
  await expect(job).toHaveCount(1);
  await expect(job).toHaveAttribute("href", UUID_PATTERN);
  const path = await job.getAttribute("href");
  await expect(review).toHaveAttribute("href", `${path}#job-applicants`);
  await review.click();
  await expect(page).toHaveURL(`${path}#job-applicants`);
  await expect(main.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Applicants", exact: true })).toBeVisible();
  await page.goto("/jobs/posted");
  await expect(posted.getByRole("article")).toHaveCount(1);
  await expect(job).toHaveAttribute("href", path!);
  await expect(posted).toContainText("Visibility: \u2068Connections only\u2069");
});
