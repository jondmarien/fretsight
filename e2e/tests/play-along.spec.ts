import { expect, playedSeconds, test } from "../helpers.ts";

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
