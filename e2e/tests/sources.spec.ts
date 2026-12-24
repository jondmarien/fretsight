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
