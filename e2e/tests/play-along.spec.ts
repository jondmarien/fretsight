import type { Locator } from "@playwright/test";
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

test("keeps the volume, and mutes", async ({ songPage: page }) => {
  const volume = page.getByTestId("volume");
  await volume.fill("0.3");
  await page.reload();
  await expect(volume).toHaveValue("0.3");
  await page.getByTestId("mute").click();
  await expect(volume).toHaveValue("0");
  await page.reload();
  await expect(volume).toHaveValue("0");
  await page.getByTestId("mute").click();
  await expect(volume).toHaveValue("0.3");
});

test("puts the words between the lines of music, only when asked", async ({ songPage: page }) => {
  let asked = 0;
  let lines = [
    { atMs: 0, text: "made up words" },
    { atMs: 4_000, text: "to sing along" },
  ];
  let otherVersion: { title: string; durationMs: number } | null = null;
  await page.route(/\/api\/songs\/[\w-]+\/lyrics$/, (route) => {
    asked++;
    return route.fulfill({ json: { lines, otherVersion } });
  });
  await page.reload();
  await scoreReady(page);
  expect(asked).toBe(0);

  const sheet = page.getByTestId("score-sheet");
  const height = (await sheet.boundingBox())!.height;
  await page.getByTestId("lyrics-toggle").click();
  const words = page.getByTestId("lyrics");
  await expect(words).toContainText("made up words");
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(height);
  await expect(words.locator("[data-now]").first()).toContainText("made");
  await expect(words.locator("mark")).toHaveText("made");

  // The choice is kept. Words of another version say so, and so does a song without any.
  otherVersion = { title: "Porch Light - Live", durationMs: 65_000 };
  await page.reload();
  await expect(page.getByTestId("lyrics-note")).toContainText("“Porch Light - Live” (1:05)");
  lines = [];
  otherVersion = null;
  await page.reload();
  await expect(page.getByTestId("lyrics-note")).toBeVisible();
  await page.getByTestId("lyrics-toggle").click();
  await expect(page.getByTestId("lyrics-note")).toHaveCount(0);
});

interface Chord {
  id: string;
  tick: number;
  durationTicks: number;
  symbol: string;
}

/** Longer than a bar is wide at any readable size. */
const HUGE = "F#7(b9,#11,b13)/A#";

for (const width of [1440, 1152, 800, 390, 320])
  test(`long chord names fit beside the diagram and in a crowded bar, ${width} px wide`, async ({
    songPage: page,
  }) => {
    let symbol = "";
    await page.route(/\/api\/songs\/[\w-]+$/, async (route) => {
      const response = await route.fetch();
      const song = (await response.json()) as { analysis: { chords: Chord[] } };
      const { chords } = song.analysis;
      for (const [index, chord] of chords.entries()) chord.symbol = index % 2 ? "Ebm7b5" : symbol;
      // The first bar with a chord gets a second one on its last beat.
      const first = chords[0]!;
      first.durationTicks = 2_880;
      chords.splice(1, 0, { ...first, id: "short", tick: 2_880, durationTicks: 960 });
      await route.fulfill({ response, json: song });
    });
    await page.setViewportSize({ width, height: 900 });

    for (symbol of ["A#m", "F#/A#", "C#m7b5", HUGE]) {
      await page.reload();
      await scoreReady(page);
      if (width < 1024) await page.getByRole("button", { name: "Chords", exact: true }).click();
      const names = page.getByTestId("chart-chord");
      await names.first().click();

      const card = page.getByTestId("now-chord");
      const inside = (await card.boundingBox())!;
      const diagram = (await card.locator(".now-diagram").boundingBox())!;
      const name = (await card.locator(".chord-name").boundingBox())!;
      expect(diagram.x + diagram.width).toBeLessThanOrEqual(inside.x + inside.width);
      expect(name.x + name.width).toBeLessThanOrEqual(diagram.x);

      const fontSize = (label: Locator): Promise<number> =>
        label.evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
      const next = page.getByTestId("next-chord");
      const nextBox = (await next.boundingBox())!;
      const nextName = (await next.locator(".chord-name").boundingBox())!;
      expect(await fontSize(next.locator(".chord-name"))).toBeGreaterThan(15.9);
      expect(nextName.x + nextName.width).toBeLessThanOrEqual(nextBox.x + nextBox.width);

      const bar = (await page.locator(".chart-bar").filter({ has: names }).first().boundingBox())!;
      for (const cell of [names.nth(0), names.nth(1)]) {
        const label = cell.locator(".chord-name");
        if (symbol !== HUGE) expect(await fontSize(label)).toBeGreaterThan(13.9);
        const box = (await cell.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width + 0.5);
        const text = (await label.boundingBox())!;
        expect(text.x + text.width).toBeLessThanOrEqual(box.x + box.width);
      }
    }
  });
