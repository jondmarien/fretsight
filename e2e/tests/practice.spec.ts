import { expect, playedSeconds, test } from "../helpers.ts";

test("a loop goes back to its start, and ends when it is switched off", async ({
  songPage: page,
}) => {
  // Two bars of the demo song, from 1.25 to 6.25 seconds.
  await page.getByTestId("chart-chord").first().click();
  await page.keyboard.press("l");
  await expect(page.getByTestId("loop-from-value")).toHaveText("2");
  while ((await page.getByTestId("loop-to-value").innerText()) !== "3")
    await page.getByTestId("loop-to-less").click();

  await page.getByTestId("play").click();
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(5);
  await expect.poll(() => playedSeconds(page), { intervals: [100] }).toBeLessThan(3);

  await page.getByRole("button", { name: "Stop looping" }).click();
  await expect(page.getByTestId("loop-editor")).toHaveCount(0);
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(8);
});

test("a loop can be a section or any range of bars", async ({ songPage: page }) => {
  await page.getByTestId("loop").click();
  const section = page.getByTestId("loop-section-select");
  await section.selectOption({ label: "Chorus" });
  await expect(page.getByTestId("loop-from-value")).toHaveText("10");
  await expect(page.getByTestId("loop-to-value")).toHaveText("13");

  await page.getByTestId("loop-from-more").click();
  await expect(page.getByTestId("loop-from-value")).toHaveText("11");
  await expect(section.locator("option:checked")).toHaveText("Own range");
});

test("counts in before the music starts", async ({ songPage: page }) => {
  await page.getByTestId("count-in").click();
  await page.getByTestId("play").click();
  await expect(page.getByTestId("count-in-beat")).toBeVisible();
  expect(await playedSeconds(page)).toBe(0);
  await expect(page.getByTestId("count-in-beat")).toHaveCount(0);
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(1);
});

test("the keys work, but not while somebody types", async ({ songPage: page }) => {
  const speed = page.getByTestId("speed");
  await page.keyboard.press("[");
  await expect(speed).toContainText("95%");
  await page.keyboard.press("]");
  await expect(speed).toContainText("100%");
  await page.keyboard.press("m");
  await expect(page.getByTestId("metronome")).toHaveAttribute("aria-pressed", "true");
  // The second bar starts at 1.25 seconds, the third at 3.75.
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playedSeconds(page)).toBe(1);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playedSeconds(page)).toBe(3);

  await page.getByTestId("open-about").click();
  await page.getByTestId("details-title").fill("");
  await page.getByTestId("details-title").pressSequentially("m [l]");
  await expect(page.getByTestId("details-title")).toHaveValue("m [l]");
  await page.keyboard.press("Escape");
  await expect(speed).toContainText("100%");
  await expect(page.getByTestId("metronome")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("loop-editor")).toHaveCount(0);
});
