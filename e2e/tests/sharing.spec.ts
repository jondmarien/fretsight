import { expect, scoreReady, signUp, test } from "../helpers.ts";

test("a share link shows the music and never the audio", async ({ songPage: page, browser }) => {
  const trackUrl = await page.evaluate(async () => {
    const id = location.pathname.split("/").pop();
    const song = (await (await fetch(`/api/songs/${id}`)).json()) as { tracks: { url: string }[] };
    return song.tracks[0]!.url;
  });
  expect((await page.request.get(trackUrl)).status()).toBe(200);

  await page.getByTestId("open-share").click();
  await page.getByTestId("create-share").click();
  const link = await page.getByRole("dialog").getByRole("textbox").inputValue();
  expect(link).toMatch(/\/s\/[\w-]{40,}$/);

  const context = await browser.newContext();
  const visitor = await context.newPage();
  const requests: string[] = [];
  visitor.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await visitor.goto(link);
  await scoreReady(visitor);
  await expect(visitor.getByTestId("song-title")).toContainText("Porch Light");
  await expect(visitor.getByTestId("score-sheet")).not.toContainText("LetRing");
  await expect(visitor.locator("audio, video, iframe")).toHaveCount(0);
  await expect(visitor.getByTestId("play")).toHaveCount(0);
  expect(requests.filter((path) => path.includes("tracks"))).toEqual([]);

  const shared = await visitor.request.get(`/api/shared/${link.split("/").pop()}`);
  expect(Object.keys((await shared.json()) as object).toSorted()).toEqual([
    "arrangements",
    "artist",
    "bars",
    "capo",
    "chords",
    "key",
    "sections",
    "suggestions",
    "tempoBpm",
    "title",
    "tuning",
  ]);
  expect((await visitor.request.get(trackUrl)).status()).toBe(401);

  await page.getByTestId("stop-sharing").click();
  await expect
    .poll(async () => (await visitor.request.get(`/api/shared/${link.split("/").pop()}`)).status())
    .toBe(404);
  await visitor.reload();
  await expect(visitor.getByTestId("share-gone")).toBeVisible();
  await context.close();
});

test("another account cannot see the song", async ({ songPage: page, browser }) => {
  const context = await browser.newContext();
  const other = await context.newPage();
  await signUp(other);
  await expect(other.getByTestId("library-empty")).toBeVisible();
  const id = page.url().split("/").pop();
  expect((await other.request.get(`/api/songs/${id}`)).status()).toBe(404);
  expect((await other.request.get(`/api/songs/${id}/tracks/original`)).status()).toBe(404);
  await context.close();
});
