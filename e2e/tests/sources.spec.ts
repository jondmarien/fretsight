import type { Page } from "@playwright/test";
import { expect, scoreReady, test, toneWav, upload } from "../helpers.ts";

test("records from the microphone", async ({ player: page }) => {
  await makePublic(page);
  await page.goto("/new");
  await page.getByTestId("record-start").click();
  await expect(page.getByTestId("recording")).toBeVisible();
  await page.waitForTimeout(2_000);
  await page.getByTestId("record-stop").click();
  await expect(page.getByTestId("recording-preview")).toBeVisible();
  // Asked for a take of one's own too, and it does not get lost over it.
  await page.getByTestId("recording-use").click();
  await expect(page.getByRole("alert")).toContainText("Confirm this first");
  await expect(page.getByTestId("promise")).toBeFocused();
  await page.getByTestId("promise").check();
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

/** The test server is one for friends, and those do not ask. */
async function makePublic(page: Page): Promise<void> {
  await page.route(/\/api\/config$/, async (route) => {
    const response = await route.fetch();
    const config = (await response.json()) as object;
    await route.fulfill({ response, json: { ...config, publicServer: true } });
  });
}

test("a server of your own takes a song without asking for a promise", async ({ player: page }) => {
  await page.goto("/new");
  await expect(page.getByText("MP3, WAV, M4A")).toContainText("minutes");
  await expect(page.getByTestId("promise")).toHaveCount(0);
  const sent = page.waitForRequest(/\/api\/songs\/upload/);
  await upload(page);
  expect(new URL((await sent).url()).searchParams.has("promise")).toBe(false);
});

test("no song is taken without the promise, and it is asked again for the next one", async ({
  player: page,
}) => {
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/songs/")) sent++;
  });
  await makePublic(page);
  await page.goto("/new");
  const box = page.getByTestId("promise");
  await expect(box).not.toBeChecked();
  // The file picker does not even open.
  let pickers = 0;
  page.on("filechooser", () => pickers++);
  await page.getByRole("button", { name: "Choose a file" }).click();
  await expect(page.getByRole("alert")).toContainText("Confirm this first");
  await expect(box).toBeFocused();
  await page.getByTestId("youtube-url").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByTestId("youtube-submit").click();
  await expect(page).toHaveURL(/\/new/);
  expect([sent, pickers]).toEqual([0, 0]);

  await box.check();
  const request = page.waitForRequest(/\/api\/songs\/upload/);
  await page
    .getByTestId("file-input")
    .setInputFiles({ name: "Mine.wav", mimeType: "audio/wav", buffer: toneWav() });
  expect(new URL((await request).url()).searchParams.get("promise")).toBe("1");
  await page.waitForURL(/\/songs\//);
  expect(sent).toBe(1);
  await page.goto("/new");
  await expect(box).not.toBeChecked();
});

test("one promise is for one recording, also when that one did not work", async ({
  player: page,
}) => {
  await page.route(/\/api\/songs\/youtube$/, (route) =>
    route.fulfill({
      status: 422,
      json: { error: { code: "youtube_unavailable", message: "private" } },
    }),
  );
  await makePublic(page);
  await page.goto("/new");
  const box = page.getByTestId("promise");
  await box.check();
  await page.getByTestId("youtube-url").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByTestId("youtube-submit").click();
  await expect(page.getByText("YouTube does not have this video")).toBeVisible();

  const file = { name: "Other.wav", mimeType: "audio/wav", buffer: toneWav() };
  await page.getByTestId("file-input").setInputFiles(file);
  await expect(page.getByRole("alert")).toContainText("Confirm this first");
  await expect(page).toHaveURL(/\/new/);
  await box.check();
  await page.getByTestId("file-input").setInputFiles(file);
  await page.waitForURL(/\/songs\//);
});
