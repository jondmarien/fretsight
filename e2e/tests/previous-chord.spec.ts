import { expect, test } from "../helpers.ts";

test("shows the chord before the current one", async ({ songPage: page }) => {
  const last = page.getByTestId("last-chord");
  const chords = page.getByTestId("chart-chord");
  const names = chords.locator(".chord-name");
  await chords.first().click();
  await expect(last).toBeEmpty();

  const symbols = await names.allTextContents();
  await names.nth(symbols.findIndex((symbol) => symbol !== symbols[0])).click();
  await expect(last).toContainText("Before");
  await expect(last.locator(".chord-name")).toHaveText(symbols[0]!);
});
