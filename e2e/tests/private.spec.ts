import { expect, signUp, test } from "../helpers.ts";

test("a tab cannot be shared, and an old public link leads nowhere", async ({
  songPage: page,
  browser,
}) => {
  await expect(page.getByTestId("open-export")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);

  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto(`/s/${"A".repeat(43)}`);
  await expect(visitor.getByRole("heading", { name: "Nothing here" })).toBeVisible();
  await expect(visitor.getByTestId("score-sheet")).toHaveCount(0);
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
