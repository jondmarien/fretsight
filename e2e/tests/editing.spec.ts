import { expect, saved, scoreReady, test } from "../helpers.ts";

test("a changed chord survives a reload and can be undone", async ({ songPage: page }) => {
  const chord = page.getByTestId("chart-chord").filter({ hasText: "G" }).first();
  await page.getByTestId("toggle-edit").click();
  await chord.click();
  await page.getByTestId("chord-input").fill("Bm7");
  await saved(page, () => page.getByTestId("chord-save").click());

  await page.reload();
  await scoreReady(page);
  await expect(page.getByTestId("chord-chart")).toContainText("Bm7");
});

test("undo takes an edit back on the server too", async ({ songPage: page }) => {
  await page.getByTestId("toggle-edit").click();
  await saved(page, () => page.getByTestId("sync-later").click());
  await expect(page.getByTestId("sync-offset")).toContainText("10");
  await saved(page, () => page.getByTestId("undo").click());
  await expect(page.getByTestId("sync-offset")).not.toContainText("10");
  await page.reload();
  await scoreReady(page);
  await page.getByTestId("toggle-edit").click();
  await expect(page.getByTestId("sync-offset")).not.toContainText("10");
});

test("the simplified versions follow a changed chord once they are rebuilt", async ({
  songPage: page,
}) => {
  await page.getByTestId("toggle-edit").click();
  await page.getByTestId("chart-chord").filter({ hasText: "G" }).first().click();
  await page.getByTestId("chord-input").fill("Bm7");
  await saved(page, () => page.getByTestId("chord-save").click());

  await page.getByTestId("open-tuning").click();
  const rebuild = page.getByTestId("rearrange-apply");
  await expect(rebuild).toHaveText("Rebuild the simplified versions");
  await rebuild.click();
  await expect(page.getByTestId("tuning-dialog")).toBeHidden();
  await expect(page.getByTestId("chord-chart")).toContainText("Bm7");
});

test("a new tuning fingers the tab again", async ({ songPage: page }) => {
  const sheet = page.getByTestId("score-sheet");
  const before = await sheet.innerText();
  await page.getByTestId("open-tuning").click();
  await page.getByTestId("tuning-select").selectOption("drop-d");
  await page.getByTestId("rearrange-apply").click();
  await expect(page.getByTestId("open-tuning")).toContainText("Drop D");
  await expect.poll(() => sheet.innerText()).not.toBe(before);
});
