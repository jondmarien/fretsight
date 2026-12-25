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

test("leaves the current and the next chord side by side while the coach is open", async ({
  songPage: page,
}) => {
  await page.getByTestId("chart-chord").nth(2).click();
  await page.getByRole("button", { name: "Coach" }).first().click();
  await expect(page.getByTestId("coach")).toBeVisible();

  const [last, now, next] = await Promise.all(
    ["last-chord", "now-chord", "next-chord"].map((id) => page.getByTestId(id).boundingBox()),
  );
  expect(last!.y + last!.height).toBeLessThanOrEqual(now!.y);
  expect(next!.y).toBe(now!.y);
  expect(now!.width).toBeGreaterThan(next!.width);
});
