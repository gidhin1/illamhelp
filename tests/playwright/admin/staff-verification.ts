import { expect, type Page } from "@playwright/test";

const id = (group: number, index: number) =>
  `f0000${group}-0000-4000-8000-${String(index).padStart(12, "0")}`;

export async function checkVerificationScope(
  page: Page,
  width: number,
  capture?: (name: string) => Promise<void>
) {
  await page.getByRole("link", { name: "Review verification requests", exact: true }).click();
  const search = page.getByLabel("Find applicant");
  const order = page.getByLabel("Order", { exact: true });
  const count = page.getByTestId("verification-queue-count");
  const queue = page.getByRole("region", { name: "Verification requests" });
  const members = queue.getByText(/^Member ID:/);
  const row = (index: number) => page.getByTestId(`verification-review-${id(400, index)}`);
  const more = queue.getByRole("button", { name: "Load more requests" });
  const match = async (query: string, index: number) => {
    await search.fill(query);
    await expect(count).toHaveText("Showing 1 of 1 request");
    await expect(row(index)).toBeVisible();
    await expect(more).toHaveCount(0);
  };

  // All but the oldest pending requests have tied timestamps. Compare the
  // entire sequence on either side of the page boundary, including the tie-break.
  const oldest = Array.from({ length: 101 }, (_, i) => `Member ID: ${id(100, i + 1)}`);
  const newest = [...oldest].reverse();
  await order.selectOption("newest");
  await expect(count).toHaveText("Showing 100 of 101 requests");
  await expect(members).toHaveText(newest.slice(0, 100));
  await match(id(500, 1), 1);
  for (const [sort, sequence] of [["newest", newest], ["oldest", oldest]] as const) {
    await order.selectOption(sort);
    await search.clear();
    await expect(count).toHaveText("Showing 100 of 101 requests");
    await expect(members).toHaveText(sequence.slice(0, 100));
    await more.click();
    await expect(count).toHaveText("Showing 101 of 101 requests");
    await expect(members).toHaveText(sequence);
    await expect(more).toHaveCount(0);
    if (sort === "newest") await match(id(500, 1), 1);
  }

  const approve = page.getByRole("button", { name: "Approve verification", exact: true });
  const reject = page.getByRole("button", { name: "Reject verification", exact: true });
  const preview = page.getByRole("button", { name: "Preview document" });
  const image = page.getByRole("img", { name: "Private verification document preview", includeHidden: true });
  const notes = page.getByLabel("Decision notes");
  const closeCompact = async () => {
    if (width < 1024) await page.getByRole("button", { name: "Back to queue", exact: true }).click();
  };
  await row(3).click();
  await preview.click();
  await expect(page.getByText(/no safe preview/i)).toBeVisible();
  await notes.fill("Supply another document.");
  await expect(approve).toBeDisabled();
  await expect(reject).toBeDisabled();
  await closeCompact();
  await row(2).click();
  await preview.click();
  await expect(page.getByText(/document failed screening/i)).toBeVisible();
  await expect(approve).toBeDisabled();
  await notes.fill(" 1234567 ");
  await expect(reject).toBeDisabled();
  await notes.fill("Supply a new copy of your passport.");
  await expect(reject).toBeEnabled();
  await expect(approve).toBeDisabled();
  await closeCompact();
  await row(1).click();
  await expect(notes).toHaveValue("");
  await expect(approve).toBeDisabled();
  await preview.click();
  await expect(image).toBeVisible();
  await expect(approve).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
  await capture?.("private-document");

  // Compact screens hide the status buttons while a case is open. Back must
  // remove the private preview even before the reviewer changes the filter.
  await closeCompact();
  if (width < 1024) await expect(image).toHaveCount(0);
  const filters = page.getByRole("group", { name: "Verification status" });
  await filters.getByRole("button", { name: "Under review" }).click();
  await expect(image).toHaveCount(0);
  await expect(count).toHaveText("Showing 1 of 1 request");
  await expect(row(102)).toBeVisible();
  await expect(page.getByTestId("verification-review-panel")).not.toContainText(id(400, 1));
  await filters.getByRole("button", { name: "All statuses" }).click();
  await expect(count).toHaveText("Showing 100 of 102 requests");
  await match("STAFFQA057", 57);
  await match(id(100, 63), 63);
  await match("Under review", 102);
  await match(id(400, 72), 72);
  await match("Utility bill", 102);
}
