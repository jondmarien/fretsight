import { expect, test } from "../helpers.ts";

test("shows the finger placement of every chord when asked, and remembers it", async ({
  songPage: page,
}) => {
  const chords = page.getByTestId("chart-chord");
  const diagrams = chords.getByRole("img", { name: /^Fingering/ });
  await expect(chords.first()).toBeVisible();
  await expect(diagrams).toHaveCount(0);

  await page.getByTestId("chord-shapes").click();
  await expect(diagrams).toHaveCount(await chords.count());

  await page.reload();
  await expect(diagrams.first()).toBeVisible();
  await page.getByTestId("chord-shapes").click();
  await expect(diagrams).toHaveCount(0);
});
