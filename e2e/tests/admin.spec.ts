import { expect, makeAdmin, scoreReady, signUp, test, toneWav, upload } from "../helpers.ts";

test("only the admin can invite, and the link fills in the code", async ({ page, browser }) => {
  await signUp(page);
  await expect(page.getByTestId("library-empty")).toBeVisible();
  await makeAdmin(page);
  await page.goto("/invites");
  await page.getByTestId("create-invite").click();
  const link = await page.getByRole("textbox", { name: "Invite link" }).inputValue();
  expect(link).toMatch(/\/sign-up#[\w-]{40,}$/);

  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(link);
  await expect(guest.getByTestId("invite-code")).toHaveValue(link.split("#")[1]!);
  await context.close();
});

test("the admin deletes audio, the song says so, and new audio brings it back", async ({
  page,
}) => {
  await signUp(page);
  await expect(page.getByTestId("library-empty")).toBeVisible();
  await makeAdmin(page);
  const title = `Stored ${Date.now()}`;
  await upload(page, `${title}.wav`);
  await scoreReady(page);
  const song = page.url();
  // Practised somewhere in it, on another day.
  const place = { positionMs: 9000, rate: 0.8, loop: { startBar: 1, endBar: 4 } };
  await page.evaluate(
    async ([url, body]) => {
      const headers = { "content-type": "application/json" };
      await fetch(url!, { method: "POST", headers, body: body! });
    },
    [`${song.replace("/songs/", "/api/songs/")}/practice`, JSON.stringify({ place, played: null })],
  );

  await page.goto("/settings");
  await expect(page.getByTestId("storage-total")).toBeVisible();
  const stored = page.getByTestId("stored-song").filter({ hasText: title });
  await page.getByTestId("storage-user").filter({ has: stored }).locator("summary").click();
  await stored.getByTestId("remove-audio").click();
  await page.getByTestId("confirm-remove-audio").click();
  await expect(stored).toHaveCount(0);

  await page.goto(song);
  await scoreReady(page);
  const notice = page.getByTestId("audio-notice");
  await expect(notice).toHaveAttribute("data-reason", "removed");
  await expect(page.getByTestId("play")).toBeDisabled();

  await notice.getByTestId("attach-audio").click();
  const dialog = page.getByTestId("attach-dialog");
  await dialog.getByTestId("promise").check();
  await dialog
    .getByTestId("attach-audio-input")
    .setInputFiles({ name: "again.wav", mimeType: "audio/wav", buffer: toneWav() });
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId("play")).toBeEnabled();
  await expect(page.getByTestId("resume-notice")).toContainText("at 80%");
  await expect(page.getByTestId("loop-to-value")).toHaveText("4");
});

test("somebody else sees neither the invites nor the storage", async ({ page, browser }) => {
  // The very first account is the admin, so this one has to come second.
  const context = await browser.newContext();
  const first = await context.newPage();
  await signUp(first);
  await expect(first.getByTestId("library-empty")).toBeVisible();
  await context.close();

  await signUp(page);
  await expect(page.getByTestId("library-empty")).toBeVisible();
  await expect(page.getByTestId("nav-invites")).toHaveCount(0);
  await page.goto("/invites");
  await expect(page).not.toHaveURL(/invites/);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("storage-total")).toHaveCount(0);
  expect((await page.request.get("/api/storage")).status()).toBe(403);
});
