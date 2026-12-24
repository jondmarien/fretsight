import { expect, playedSeconds, scoreReady, test } from "../helpers.ts";

test("plays, follows the score, and switches tracks in place", async ({ songPage: page }) => {
  const requested = new Set<string>();
  page.on("request", (request) => {
    const kind = /\/tracks\/(\w+)/.exec(request.url())?.[1];
    if (kind) requested.add(kind);
  });
  const cursor = page.locator(".at-cursor-beat");

  await page.getByTestId("play").click();
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId("now-chord")).toContainText("G");
  const before = await cursor.boundingBox();

  const at = await playedSeconds(page);
  await page.getByTestId("source-instrumental").click();
  await expect.poll(() => requested.has("instrumental")).toBe(true);
  await expect.poll(() => playedSeconds(page)).toBeGreaterThan(at);
  expect(await playedSeconds(page)).toBeLessThan(at + 4);
  await page.getByTestId("source-guitarless").click();
  await expect.poll(() => requested.has("guitarless")).toBe(true);

  await expect(page.getByTestId("now-chord")).toContainText("D");
  expect(await cursor.boundingBox()).not.toEqual(before);

  await page.keyboard.press("Space");
  const paused = await playedSeconds(page);
  await page.waitForTimeout(1_200);
  expect(await playedSeconds(page)).toBe(paused);
});

test("changes speed and shows the simplified versions", async ({ songPage: page }) => {
  await page.getByTestId("slower").click();
  await expect(page.getByTestId("speed")).not.toContainText("100");

  const sheet = page.getByTestId("score-sheet");
  const original = await sheet.innerText();
  await page.getByTestId("arrangement-simplified").click();
  await expect.poll(() => sheet.innerText()).not.toBe(original);
  const picking = await sheet.innerText();
  await page.getByTestId("arrangement-strumming").click();
  await expect.poll(() => sheet.innerText()).not.toBe(picking);
});

interface Chord {
  id: string;
  tick: number;
  durationTicks: number;
  symbol: string;
}

for (const width of [1440, 1152, 800, 390])
  for (const symbol of ["A#m", "F#/A#", "C#m7b5"])
    test(`${symbol} fits beside its diagram and in a crowded bar, ${width} px wide`, async ({
      songPage: page,
    }) => {
      await page.route(/\/api\/songs\/[\w-]+$/, async (route) => {
        const response = await route.fetch();
        const song = (await response.json()) as { analysis: { chords: Chord[] } };
        const { chords } = song.analysis;
        for (const chord of chords) chord.symbol = symbol;
        // The first bar gets a second chord on its last beat.
        const first = chords[0]!;
        first.durationTicks = 2_880;
        chords.splice(1, 0, { ...first, id: "short", tick: 2_880, durationTicks: 960 });
        await route.fulfill({ response, json: song });
      });
      await page.setViewportSize({ width, height: 900 });
      await page.reload();
      await scoreReady(page);
      if (width < 1024) await page.getByRole("button", { name: "Chords", exact: true }).click();
      await page.getByTestId("chart-chord").first().click();

      const card = page.getByTestId("now-chord");
      const inside = (await card.boundingBox())!;
      const diagram = (await card.locator(".now-diagram").boundingBox())!;
      const name = (await card.locator(".chord-name").boundingBox())!;
      expect(diagram.x + diagram.width).toBeLessThanOrEqual(inside.x + inside.width);
      expect(name.x + name.width).toBeLessThanOrEqual(diagram.x);

      const cells = page.locator(".chart-bar").first().getByTestId("chart-chord");
      await expect(cells).toHaveCount(2);
      for (const cell of await cells.all()) {
        const label = cell.locator(".chord-name");
        const size = await label.evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
        expect(size).toBeGreaterThanOrEqual(14);
        const box = (await cell.boundingBox())!;
        const text = (await label.boundingBox())!;
        expect(text.x + text.width).toBeLessThanOrEqual(box.x + box.width);
      }
    });
