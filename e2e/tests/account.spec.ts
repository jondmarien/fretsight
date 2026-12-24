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
