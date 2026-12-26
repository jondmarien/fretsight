import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { DATA_DIR } from "../environment.ts";
import { expect, scoreReady, test, upload } from "../helpers.ts";

const MINUTE = 60_000;

/** The day this many days ago, by the clock of the browser. */
const dayAgo = (page: Page, days: number): Promise<string> =>
  page.evaluate((ago) => {
    const date = new Date();
    date.setHours(12);
    date.setDate(date.getDate() - ago);
    const two = (value: number): string => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }, days);

/** Replaces everything this account has ever practised. `played` has the time for each number of days ago. */
async function practise(page: Page, played: Record<number, number>): Promise<void> {
  const session = await page.request.get("/api/auth/get-session");
  const { user } = (await session.json()) as { user: { id: string } };
  const rows = await Promise.all(
    Object.entries(played).map(async ([ago, ms]) => ({ day: await dayAgo(page, Number(ago)), ms })),
  );
  const db = new Database(join(DATA_DIR, "fretsight.db"));
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("DELETE FROM practice_time WHERE user_id = ?", [user.id]);
    for (const { day, ms } of rows)
      db.run("INSERT INTO practice_time (id, user_id, day, ms) VALUES (?, ?, ?, ?)", [
        randomUUID(),
        user.id,
        day,
        ms,
      ]);
  } finally {
    db.close();
  }
}

/** A minute on each day from `from` days ago to `to` days ago. */
const minutes = (from: number, to: number): Record<number, number> =>
  Object.fromEntries(Array.from({ length: from - to + 1 }, (_, i) => [to + i, MINUTE]));

const marks = (page: Page): Promise<(string | null)[]> =>
  page
    .getByTestId("streak-marks")
    .getByRole("listitem")
    .evaluateAll((items) => items.map((item) => item.getAttribute("data-mark")));

test("shows the streak, the rest days in it, and what today means", async ({ player: page }) => {
  await page.goto("/");
  await practise(page, { ...minutes(9, 4), ...minutes(2, 1) });
  await page.goto("/practice");
  await expect(page.getByTestId("streak-days")).toHaveText("8 day streak");
  await expect(page.getByTestId("streak-line")).toHaveText(
    "Play for a minute to make it 9, or take the day off: you have 1 rest day.",
  );
  await expect(page.getByTestId("streak-totals")).toHaveText("Best: 8 days. 8 days played in all.");
  expect(await marks(page)).toEqual([
    "played",
    "played",
    "played",
    "rest",
    "played",
    "played",
    "open",
  ]);
  await page.goto("/");
  await expect(page.getByTestId("practice-link")).toContainText("8-day streak.");
});

test("a streak that ended is not rubbed in, and can come back", async ({ player: page }) => {
  await page.goto("/");
  await practise(page, minutes(14, 5));
  await page.goto("/practice");
  await expect(page.getByTestId("streak-days")).toHaveText("Your streak");
  await expect(page.getByTestId("streak-line")).toHaveText(
    "Play on 3 days in a row, and your 10 days come back.",
  );
  await expect(page.getByTestId("share-streak")).toHaveCount(0);

  await practise(page, { ...minutes(14, 5), ...minutes(2, 0) });
  await page.reload();
  await expect(page.getByTestId("streak-days")).toHaveText("13 day streak");
  await expect(page.getByTestId("streak-line")).toHaveText("Today counts. You have no rest days.");
});

test("whoever does not want it can hide it everywhere", async ({ player: page }) => {
  await page.goto("/");
  await practise(page, minutes(3, 0));
  await page.goto("/practice");
  await page.getByTestId("hide-streak").click();
  await expect(page.getByTestId("streak")).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByTestId("practice-link")).toContainText("in the last 7 days");
  await expect(page.getByTestId("practice-link")).not.toContainText("streak");
  await page.goto("/practice");
  await page.getByTestId("show-streak").click();
  await expect(page.getByTestId("streak-days")).toHaveText("4 day streak");
});

test("a song says that today counts once the music stops, and once only", async ({
  player: page,
}) => {
  await upload(page);
  await scoreReady(page);
  // Three seconds are missing for today.
  await practise(page, { ...minutes(6, 1), 0: MINUTE - 3000 });
  await page.reload();
  await scoreReady(page);
  const notice = page.getByTestId("streak-notice");
  await page.getByTestId("play").click();
  await page.waitForTimeout(6000);
  await expect(notice).toHaveCount(0);
  await page.getByTestId("play").click();
  await expect(notice).toContainText("Day 7 of your streak.");

  await notice.getByTestId("share-streak").click();
  await expect(page.getByTestId("streak-picture")).toHaveAttribute(
    "alt",
    /^7 days of guitar, since /,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("share-streak-dialog")).toHaveCount(0);

  await page.getByTestId("play").click();
  await expect(notice).toHaveCount(0);
  await page.getByTestId("play").click();
  await page.waitForTimeout(1500);
  await expect(notice).toHaveCount(0);
});

test("the streak can be saved, copied and shared as a picture", async ({ player: page }) => {
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.assign(navigator, {
      canShare: () => true,
      share: ({ files }: { files: { name: string; type: string }[] }) => {
        shared.push(...files.map(({ name, type }) => `${name} ${type}`));
        return Promise.reject(new DOMException("Closed", "AbortError"));
      },
    });
  });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await practise(page, minutes(11, 0));
  await page.goto("/practice");
  await page.getByTestId("share-streak").click();
  const picture = page.getByTestId("streak-picture");
  await expect(picture).toBeVisible();
  expect(
    await picture.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]),
  ).toEqual([1080, 1080]);

  const download = page.waitForEvent("download");
  await page.getByTestId("streak-save").click();
  expect((await download).suggestedFilename()).toBe("12-days-of-guitar.png");

  await page.getByTestId("streak-copy").click();
  await expect(page.getByTestId("streak-copy")).toHaveText("Copied");
  expect(
    await page.evaluate(async () =>
      (await navigator.clipboard.read()).flatMap(({ types }) => types),
    ),
  ).toContain("image/png");

  await page.getByTestId("streak-share").click();
  expect(await page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual([
    "12-days-of-guitar.png image/png",
  ]);
  // Closing the menu of the phone is not an error.
  await expect(page.getByTestId("share-streak-dialog").getByRole("alert")).toHaveCount(0);
});

test("the streak fits on a small phone", async ({ player: page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await practise(page, minutes(120, 0));
  await page.goto("/practice");
  await expect(page.getByTestId("streak-days")).toHaveText("121 day streak");
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
});
