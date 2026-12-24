import { expect, playedSeconds, test } from "../helpers.ts";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("fits a phone and plays", async ({ songPage: page }) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByTestId("play").tap();
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(2);
});
