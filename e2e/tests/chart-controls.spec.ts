import { expect, test } from "../helpers.ts";

for (const [width, height] of [
  [1280, 600],
  [390, 700],
] as const)
  test(`the chart's buttons stay in reach at the end of the song, ${width} px wide`, async ({
    songPage: page,
  }) => {
    await page.setViewportSize({ width, height });
    if (width < 1024) await page.getByTestId("pane-chords").click();
    const last = page.getByTestId("chart-chord").last();
    await last.scrollIntoViewIfNeeded();
    for (const id of ["chord-shapes", "other-shapes"])
      await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });

    // The buttons take their own room, so they never hide a chord either.
    const buttons = (await page.getByTestId("chord-shapes").boundingBox())!;
    const chords = (await page.locator(".chart-scroll").boundingBox())!;
    expect(chords.y).toBeGreaterThanOrEqual(buttons.y + buttons.height);
  });

test("a song without lyrics says so above the tab, and the tab keeps its place", async ({
  songPage: page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  let answer = (): void => {};
  const asked = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/\/api\/songs\/[\w-]+\/lyrics$/, async (route) => {
    await asked;
    await route.fulfill({ json: { lines: [], otherVersion: null } });
  });
  await page.getByTestId("lyrics-toggle").click();
  const note = page.getByTestId("lyrics-note");
  await expect(note).toContainText("Looking for");
  answer();
  await expect(note).toContainText("No lyrics found");

  const [above, paper, dock] = await Promise.all(
    [note, page.locator(".paper-scroll"), page.locator(".workspace-dock")].map((part) =>
      part.boundingBox(),
    ),
  );
  expect(paper!.y).toBeGreaterThanOrEqual(above!.y + above!.height);
  expect(paper!.y + paper!.height).toBeLessThanOrEqual(dock!.y);
});

test("the tempo follows the speed, and a typed tempo sets it", async ({ songPage: page }) => {
  const tempo = page.getByTestId("tempo");
  const facts = page.getByTestId("open-about");
  await expect(tempo).toHaveValue("96");
  await expect(facts).toContainText("96 BPM");

  await page.getByTestId("slower").click();
  await expect(tempo).toHaveValue("91");
  await expect(facts).toContainText("91 BPM (−5)");

  await tempo.fill("72");
  await tempo.press("Enter");
  await expect(page.getByTestId("speed")).toContainText("75%");
  await expect(facts).toContainText("72 BPM (−24)");

  await page.getByTestId("speed").click();
  await expect(tempo).toHaveValue("96");
  await expect(facts).not.toContainText("(");
});
