import { expect, scoreReady, test, toneWav, upload } from "../helpers.ts";

test("records from the microphone", async ({ player: page }) => {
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

test("no song is taken without the promise, and it is asked again for the next one", async ({
  player: page,
}) => {
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/songs/")) sent++;
  });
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

  await upload(page);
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
