import { expect, test } from "../helpers.ts";

test("another shape for a chord is marked, kept, and can be taken back", async ({
  songPage: page,
}) => {
  const mine = page.getByTestId("chord-chart").getByText("Your shape");
  await page.getByTestId("chord-shapes").click();
  await page.getByTestId("other-shapes").click();
  const dialog = page.getByTestId("shapes-dialog");
  const cards = dialog.getByTestId("shape-card");
  await expect(cards.first()).toHaveAttribute("aria-pressed", "true");

  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(cards.first()).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(mine.first()).toBeVisible();

  await page.reload();
  await expect(mine.first()).toBeVisible();
  await page.getByTestId("other-shapes").click();
  await cards.first().click();
  await page.keyboard.press("Escape");
  await expect(mine).toHaveCount(0);
});

test("an own shape goes when a new tuning makes it wrong, and comes back with the old one", async ({
  songPage: page,
}) => {
  const mine = page.getByTestId("chord-chart").getByText("Your shape");
  const tune = async (id: string, name: string): Promise<void> => {
    await page.getByTestId("open-tuning").click();
    await page.getByTestId("tuning-select").selectOption(id);
    await page.getByTestId("rearrange-apply").click();
    await expect(page.getByTestId("setup")).toContainText(name);
  };
  await page.getByTestId("chord-shapes").click();
  await page.getByTestId("other-shapes").click();
  await page.getByTestId("shape-card").nth(1).click();
  await page.keyboard.press("Escape");
  await expect(mine.first()).toBeVisible();

  await tune("open-g", "Open G");
  await expect(mine).toHaveCount(0);
  await tune("standard", "Standard");
  await expect(mine.first()).toBeVisible();
});
