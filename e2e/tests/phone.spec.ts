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

test("shows the chord before, now and next without covering each other", async ({
  songPage: page,
}) => {
  await page.getByRole("button", { name: "Chords", exact: true }).tap();
  await page.getByTestId("chart-chord").nth(2).tap();
  const [last, now, next] = await Promise.all(
    ["last-chord", "now-chord", "next-chord"].map((id) => page.getByTestId(id).boundingBox()),
  );
  expect(last!.y + last!.height).toBeLessThanOrEqual(now!.y);
  expect(now!.x + now!.width).toBeLessThanOrEqual(next!.x);
  expect(next!.x + next!.width).toBeLessThanOrEqual(390);
});
