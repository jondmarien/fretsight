import type { Page } from "@playwright/test";
import { expect, saved, scoreReady, test } from "../helpers.ts";

/** Invented words, sung as fast as rap: about six a second. */
const WORDS =
  "paper lantern rolling over seven copper buttons while the kettle rattles under yellow thunder and I stumble into Tuesday with a pocket full of pepper";

function fastLines(endMs: number) {
  const words = WORDS.split(" ");
  let next = 0;
  const lines = [];
  for (let atMs = 1_250; atMs < endMs; atMs += 2_500) {
    const text = Array.from({ length: 15 }, () => words[next++ % words.length]).join(" ");
    lines.push({ atMs, text });
  }
  return lines;
}

/** Only the music on screen is drawn, and all of it is to be checked. */
const TALL = 3_600;

interface Bars {
  bars: { beats: unknown[] }[];
}

/** A song with a few notes and many words. Bars with nothing in them are drawn very narrow. */
async function openFastSong(page: Page, lines = fastLines(41_250)): Promise<void> {
  await page.route(/\/api\/songs\/[\w-]+$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const song = (await response.json()) as { analysis: { arrangements: Bars[] } };
    for (const { bars } of song.analysis.arrangements)
      for (const [index, bar] of bars.entries()) if (index % 4 !== 1) bar.beats = [];
    await route.fulfill({ response, json: song });
  });
  await page.route(/\/api\/songs\/[\w-]+\/lyrics$/, (route) =>
    route.fulfill({ json: { lines, otherVersion: null } }),
  );
  await page.reload();
  await scoreReady(page);
}

/** What is wrong with the words on the page: nothing, one would hope. */
const collisions = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const box = (element: Element) => element.getBoundingClientRect();
    const sheet = document.querySelector("[data-testid=score-sheet]")!;
    const words = [...document.querySelectorAll("[data-testid=lyrics] > span")];
    // Signs of the music font have boxes many times their own size, so only the others count.
    const music = [...sheet.querySelectorAll("svg text, svg rect")].filter(
      (element) => box(element).width > 0 && !/[\uE000-\uF8FF]/.test(element.textContent),
    );
    const meet = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
    const problems: string[] = words.length === 0 || music.length === 0 ? ["nothing drawn"] : [];
    for (const [i, word] of words.entries()) {
      const at = box(word);
      if (music.some((element) => meet(at, box(element))))
        problems.push(`music: ${word.textContent}`);
      if (words.slice(i + 1).some((other) => meet(at, box(other))))
        problems.push(`words: ${word.textContent}`);
      if (at.right > box(sheet).right + 1) problems.push(`page: ${word.textContent}`);
    }
    return problems;
  });

const rowCount = (page: Page): Promise<number> =>
  page
    .locator("[data-testid=lyrics] > span")
    .evaluateAll((words) => new Set(words.map((word) => (word as HTMLElement).style.top)).size);

for (const width of [1440, 800, 390, 320])
  test(`fast words stay clear of the music and each other, ${width} px wide`, async ({
    songPage: page,
  }) => {
    await page.setViewportSize({ width, height: TALL });
    await openFastSong(page);
    await page.getByTestId("lyrics-toggle").click();
    await expect(page.getByTestId("lyrics")).toContainText("paper lantern");
    await expect.poll(() => collisions(page)).toEqual([]);
  });

test("the music goes back to its own rows without the words", async ({ songPage: page }) => {
  await page.setViewportSize({ width: 1900, height: TALL });
  await openFastSong(page);
  const sheet = page.getByTestId("score-sheet");
  const height = (await sheet.boundingBox())!.height;
  await page.getByTestId("lyrics-toggle").click();
  await expect.poll(() => rowCount(page)).toBeGreaterThan(2);
  await expect.poll(() => collisions(page)).toEqual([]);

  // A narrower and then a wider window lays everything out again.
  const rows = await rowCount(page);
  await page.setViewportSize({ width: 700, height: TALL });
  await expect.poll(() => rowCount(page)).toBeGreaterThan(rows);
  await expect.poll(() => collisions(page)).toEqual([]);
  await page.setViewportSize({ width: 1900, height: TALL });
  await expect.poll(() => rowCount(page)).toBe(rows);
  await expect.poll(() => collisions(page)).toEqual([]);

  await page.getByTestId("lyrics-toggle").click();
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBe(height);
});

test("fast words stay clear of the music after an edit and at another size", async ({
  songPage: page,
}) => {
  await page.setViewportSize({ width: 1440, height: TALL });
  await openFastSong(page);
  await page.getByTestId("lyrics-toggle").click();
  await expect(page.getByTestId("lyrics")).toContainText("paper lantern");

  await page.getByTestId("toggle-edit").click();
  await page.getByTestId("chart-chord").filter({ hasText: "G" }).first().click();
  await page.getByTestId("chord-input").fill("Bm7");
  await saved(page, () => page.getByTestId("chord-save").click());
  await expect(page.getByTestId("score-sheet")).toContainText("Bm7");
  await expect.poll(() => collisions(page)).toEqual([]);

  const rows = await rowCount(page);
  await page.getByRole("button", { name: "Larger tab" }).click();
  await page.getByRole("button", { name: "Larger tab" }).click();
  await expect.poll(() => rowCount(page)).toBeGreaterThan(rows);
  await expect.poll(() => collisions(page)).toEqual([]);
});
