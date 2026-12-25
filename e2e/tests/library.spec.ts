import { readFile } from "node:fs/promises";
import { expect, saved, scoreReady, test } from "../helpers.ts";

test("names can be changed and show up in the library", async ({ songPage: page }) => {
  const title = `Harbour ${Date.now()}`;
  await page.getByTestId("open-about").click();
  await page.getByTestId("details-title").fill(title);
  await page.getByTestId("details-artist").fill("Somebody Else");
  await page.getByTestId("details-dialog").getByRole("textbox").nth(2).fill("Opening");
  await saved(page, () => page.getByTestId("details-save").click());
  await expect(page.getByTestId("song-title")).toHaveText(title);

  await page.reload();
  await scoreReady(page);
  await page.getByTestId("loop").click();
  await expect(page.getByTestId("loop-section-select")).toContainText("Opening");

  await page.goto("/");
  await expect(page.getByTestId("song-row").filter({ hasText: title })).toContainText(
    "Somebody Else",
  );
});

test("deleting a song asks first, and then takes everything with it", async ({
  songPage: page,
}) => {
  const id = page.url().split("/").pop()!;
  const title = `Goner ${Date.now()}`;
  await page.getByTestId("open-about").click();
  await page.getByTestId("details-title").fill(title);
  await saved(page, () => page.getByTestId("details-save").click());

  await page.goto("/");
  const row = page.getByTestId("song-row").filter({ hasText: title });
  await row.getByTestId("delete-song").click();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(row).toBeVisible();

  await row.getByTestId("delete-song").click();
  await page.getByTestId("confirm-delete").click();
  await expect(row).toHaveCount(0);
  expect((await page.request.get(`/api/songs/${id}`)).status()).toBe(404);
  expect((await page.request.get(`/api/songs/${id}/tracks/original`)).status()).toBe(404);
});

test("a song can be taken along as a Guitar Pro file and as text", async ({ songPage: page }) => {
  await page.getByTestId("open-export").click();
  const [guitarPro] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-gp").click(),
  ]);
  expect(guitarPro.suggestedFilename()).toBe("Porch Light.gp");
  // Guitar Pro 7 files are ZIP archives.
  const file = await readFile(await guitarPro.path());
  expect(file.subarray(0, 2).toString()).toBe("PK");

  const [text] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-tex").click(),
  ]);
  expect(text.suggestedFilename()).toBe("Porch Light.alphatex");
  expect(await readFile(await text.path(), "utf8")).toContain("Porch Light");
});
