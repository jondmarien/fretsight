import type { Page } from "@playwright/test";
import { expect, scoreReady, test, upload } from "../helpers.ts";

test("records from the microphone", async ({ player: page }) => {
  await page.goto("/new");
  await page.getByTestId("record-start").click();
  await expect(page.getByTestId("recording")).toBeVisible();
  await page.waitForTimeout(2_000);
  await page.getByTestId("record-stop").click();
  await expect(page.getByTestId("recording-preview")).toBeVisible();
  await page.getByTestId("recording-use").click();
  await page.waitForURL(/\/songs\//);
  await scoreReady(page);
});

test("explains a file that is not audio", async ({ player: page }) => {
  await upload(page, "notes.mp3", Buffer.from("just some text, not music\n".repeat(200)));
  const status = page.getByTestId("song-status");
  await expect(status).toHaveAttribute("data-status", "failed");
  await expect(status).not.toContainText(/ffmpeg|ffprobe|traceback|\/tmp/i);
});

test("rejects links that are not YouTube videos", async ({ player: page }) => {
  await page.goto("/new");
  for (const url of ["https://example.com/watch?v=dQw4w9WgXcQ", "http://127.0.0.1:8799/healthz"]) {
    await page.getByTestId("youtube-url").fill(url);
    await page.getByTestId("youtube-submit").click();
    await expect(page.getByText("That is not a link to a YouTube video.")).toBeVisible();
    await expect(page).toHaveURL(/\/new/);
  }
});

/** What the server says about the key that pays and about sound. No OpenAI key is needed. */
async function astraStatus(page: Page, source: string, sendsAudio: boolean): Promise<void> {
  const json = { source, keyHint: null, spentUsd: 0, capUsd: null, problem: null, sendsAudio };
  await page.route(/\/api\/astra$/, (route) => route.fulfill({ json }));
}

for (const source of ["own", "server"])
  test(`says that recordings go to OpenAI (${source} key)`, async ({ player: page }) => {
    await astraStatus(page, source, true);
    await page.goto("/new");
    const notice = page.getByTestId("recording-notice");
    await expect(notice).toContainText("its recording goes to OpenAI");
    await notice.getByRole("link").click();
    await expect(page.getByRole("heading", { name: "Before you add a key" })).toBeInViewport();
  });

for (const [why, source, sendsAudio] of [
  ["there is no key", "none", true],
  ["the server keeps recordings to itself", "own", false],
] as const)
  test(`says nothing about OpenAI when ${why}`, async ({ player: page }) => {
    await astraStatus(page, source, sendsAudio);
    const answered = page.waitForResponse(/\/api\/astra$/);
    await page.goto("/new");
    await answered;
    await expect(page.getByTestId("youtube-url")).toBeVisible();
    await expect(page.getByTestId("recording-notice")).toHaveCount(0);
  });
