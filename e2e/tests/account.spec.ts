import { createInvite, expect, signUp, test } from "../helpers.ts";

test("an invite works once, and a made-up one never", async ({ page, browser }) => {
  const invite = createInvite();
  await signUp(page, invite);
  await expect(page.getByTestId("library-empty")).toBeVisible();

  for (const code of [invite, "not-a-real-invite"]) {
    const context = await browser.newContext();
    const other = await context.newPage();
    await signUp(other, code);
    await expect(other.getByRole("alert")).toContainText(/invite/i);
    await expect(other).toHaveURL(/sign-up/);
    await context.close();
  }
});

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto("/new");
  await expect(page).toHaveURL(/sign-in/);
});

test("signing out closes the library, and only the right password opens it", async ({ page }) => {
  await signUp(page);
  await expect(page.getByTestId("library-empty")).toBeVisible();
  const session = await page.request.get("/api/auth/get-session");
  const { email } = ((await session.json()) as { user: { email: string } }).user;

  await page.getByTestId("sign-out").click();
  await expect(page).toHaveURL(/sign-in/);
  expect((await page.request.get("/api/songs")).status()).toBe(401);

  await page.getByTestId("email").fill(email);
  await page.getByTestId("password").fill("not-the-right-one");
  await page.getByTestId("sign-in-submit").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByTestId("password").fill("correct-horse-battery");
  await page.getByTestId("sign-in-submit").click();
  await expect(page.getByTestId("library-empty")).toBeVisible();
});
