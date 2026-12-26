import type { Page } from "@playwright/test";
import { expect, playedSeconds, scoreReady, test } from "../helpers.ts";

test("a loop goes back to its start, and ends when it is switched off", async ({
  songPage: page,
}) => {
  // Two bars of the demo song, from 1.25 to 6.25 seconds.
  await page.getByTestId("chart-chord").first().click();
  await page.keyboard.press("l");
  await expect(page.getByTestId("loop-from-value")).toHaveText("2");
  while ((await page.getByTestId("loop-to-value").innerText()) !== "3")
    await page.getByTestId("loop-to-less").click();

  await page.getByTestId("play").click();
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(5);
  await expect.poll(() => playedSeconds(page), { intervals: [100] }).toBeLessThan(3);

  await page.getByRole("button", { name: "Stop looping" }).click();
  await expect(page.getByTestId("loop-editor")).toHaveCount(0);
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(8);
});

test("a loop can be a section or any range of bars", async ({ songPage: page }) => {
  await page.getByTestId("loop").click();
  const section = page.getByTestId("loop-section-select");
  await section.selectOption({ label: "Chorus" });
  await expect(page.getByTestId("loop-from-value")).toHaveText("10");
  await expect(page.getByTestId("loop-to-value")).toHaveText("13");

  await page.getByTestId("loop-from-more").click();
  await expect(page.getByTestId("loop-from-value")).toHaveText("11");
  await expect(section.locator("option:checked")).toHaveText("Own range");
});

test("counts in before the music starts", async ({ songPage: page }) => {
  await page.getByTestId("count-in").click();
  await page.getByTestId("play").click();
  await expect(page.getByTestId("count-in-beat")).toBeVisible();
  expect(await playedSeconds(page)).toBe(0);
  await expect(page.getByTestId("count-in-beat")).toHaveCount(0);
  await expect.poll(() => playedSeconds(page)).toBeGreaterThanOrEqual(1);
});

test("the keys work, but not while somebody types", async ({ songPage: page }) => {
  const speed = page.getByTestId("speed");
  await page.keyboard.press("[");
  await expect(speed).toContainText("95%");
  await page.keyboard.press("]");
  await expect(speed).toContainText("100%");
  await page.keyboard.press("m");
  await expect(page.getByTestId("metronome")).toHaveAttribute("aria-pressed", "true");
  // The second bar starts at 1.25 seconds, the third at 3.75.
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playedSeconds(page)).toBe(1);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playedSeconds(page)).toBe(3);

  await page.getByTestId("open-about").click();
  await page.getByTestId("details-title").fill("");
  await page.getByTestId("details-title").pressSequentially("m [l]");
  await expect(page.getByTestId("details-title")).toHaveValue("m [l]");
  await page.keyboard.press("Escape");
  await expect(speed).toContainText("100%");
  await expect(page.getByTestId("metronome")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("loop-editor")).toHaveCount(0);
});

/** A song long enough to stop somewhere in it. Everything here waits for what the server has stored. */
const reported = (page: Page) =>
  page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/practice"),
  );

async function loopBars(page: Page, from: number, to: number): Promise<void> {
  await page.getByTestId("loop").click();
  const set = async (id: string, bar: number): Promise<void> => {
    const now = Number(await page.getByTestId(`${id}-value`).innerText());
    const button = page.getByTestId(`${id}-${now < bar ? "more" : "less"}`);
    for (let i = 0; i < Math.abs(bar - now); i++) await button.click();
  };
  // The first bar cannot go past the last one, nor the other way round.
  await set("loop-from", 1);
  await set("loop-to", to);
  await set("loop-from", from);
}

test("a loop can be saved with a name, picked again, renamed and deleted", async ({
  songPage: page,
}) => {
  await loopBars(page, 2, 3);
  await page.getByTestId("save-loop").click();
  await expect(page.getByTestId("loop-name")).toHaveValue("Bars 2 to 3");
  // Typed as people do: the name is ready to be written over, and Enter saves it.
  await expect(page.getByTestId("loop-name")).toBeFocused();
  await page.keyboard.type("Hard change");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-loop-dialog")).toHaveCount(0);
  await expect(page.getByTestId("save-loop")).toHaveText("Edit loop");

  await page.reload();
  await scoreReady(page);
  await page.getByTestId("loop").click();
  const list = page.getByTestId("loop-section-select");
  await expect(list.locator("optgroup")).toHaveCount(2);
  await list.selectOption({ label: "Hard change" });
  await expect(page.getByTestId("loop-from-value")).toHaveText("2");
  await expect(page.getByTestId("loop-to-value")).toHaveText("3");

  await page.getByTestId("save-loop").click();
  await page.getByTestId("loop-name").fill("Easy now");
  await page.getByTestId("loop-save").click();
  await expect(list.locator("option:checked")).toHaveText("Easy now");
  await page.getByTestId("save-loop").click();
  await page.getByTestId("loop-delete").click();
  await expect(page.getByTestId("save-loop")).toHaveText("Save loop");
  await expect(list.locator("option:checked")).toHaveText("Own range");
});

test("the speed trainer makes the loop faster by itself, until it is stopped", async ({
  songPage: page,
}) => {
  await loopBars(page, 2, 2);
  await page.getByTestId("speed-trainer").click();
  // From 95 to 125 percent in steps of 25, one round each, so that there is little to wait for.
  const press = async (id: string, times: number): Promise<void> => {
    for (let i = 0; i < times; i++) await page.getByTestId(id).click();
  };
  await press("trainer-to-more", 5);
  await press("trainer-from-more", 7);
  await press("trainer-step-more", 20);
  await press("trainer-rounds-less", 1);
  await expect(page.getByTestId("trainer-summary")).toContainText("3 rounds");
  await page.getByTestId("trainer-start").click();

  const status = page.getByTestId("trainer-status");
  await expect(status).toContainText("Round 1 of 3 at 95%, then 120%");
  await expect(status).toContainText("Round 2 of 3 at 120%, then 125%");
  await expect(page.getByTestId("speed")).toContainText("120%");
  await expect(status).toContainText("Round 3 of 3 at 125%");
  await expect(status).toContainText("All rounds done");
  await expect(page.getByTestId("play")).toHaveAccessibleName("Pause");
  await page.getByTestId("trainer-stop").click();
  await expect(status).toHaveCount(0);
  await expect(page.getByTestId("speed")).toContainText("125%");
});

test("a song opens where you stopped, and its time is in the log", async ({ songPage: page }) => {
  await loopBars(page, 2, 3);
  for (let i = 0; i < 2; i++) await page.getByTestId("slower").click();
  await page.getByTestId("play").click();
  await page.waitForTimeout(6000);
  const stored = reported(page);
  await page.getByTestId("play").click();
  await stored;

  await page.reload();
  await scoreReady(page);
  const notice = page.getByTestId("resume-notice");
  await expect(notice).toContainText("at 90%");
  await expect(page.getByTestId("speed")).toContainText("90%");
  await expect(page.getByTestId("loop-from-value")).toHaveText("2");
  await expect(page.getByTestId("play")).toHaveAccessibleName("Play");
  await page.getByTestId("start-over").click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId("loop-editor")).toHaveCount(0);
  await expect(page.getByTestId("speed")).toContainText("100%");
  expect(await playedSeconds(page)).toBe(0);

  await page.goto("/");
  await expect(page.getByTestId("practice-link")).toContainText("in the last 7 days");
  await page.getByTestId("practice-link").getByRole("link").click();
  await expect(page.getByTestId("practice-column")).toHaveCount(28);
  await page.getByTestId("practice-column").last().hover();
  await expect(page.getByTestId("practice-day")).toContainText("minute");
  await expect(page.getByTestId("practice-song").first()).toBeVisible();
});

test("leaving a song through a link keeps the place", async ({ songPage: page }) => {
  await loopBars(page, 2, 3);
  await page.getByTestId("play").click();
  await page.waitForTimeout(6000);
  const url = page.url();
  const stored = reported(page);
  await page
    .getByRole("link", { name: /songs|fretsight/i })
    .first()
    .click();
  const report = (await stored).request().postDataJSON() as { place: { loop: object } };
  expect(report.place.loop).toEqual({ startBar: 1, endBar: 3 });
  await page.goto(url);
  await expect(page.getByTestId("resume-notice")).toBeVisible();
  await expect(page.getByTestId("loop-to-value")).toHaveText("3");
});

test("on a phone the practice tools leave room for the tab", async ({ songPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tabHeight = async (): Promise<number> =>
    (await page.locator(".workspace-score").boundingBox())?.height ?? 0;
  await loopBars(page, 2, 3);
  const looping = await tabHeight();
  await page.getByTestId("speed-trainer").click();
  await page.getByTestId("trainer-start").click();
  await expect(page.getByTestId("trainer-status")).toBeVisible();
  // While the hands are busy there is more of the tab, not less.
  expect(await tabHeight()).toBeGreaterThan(looping);
  await page.waitForTimeout(6000);
  const stored = reported(page);
  await page.getByTestId("play").click();
  await stored;
  await page.reload();
  await scoreReady(page);
  await expect(page.getByTestId("resume-notice")).toBeVisible();
  expect(looping - (await tabHeight())).toBeLessThan(70);
});

test("no button of the player lies on top of another, at any width of a laptop", async ({
  songPage: page,
}) => {
  await page.getByTestId("slower").click();
  for (const width of [1024, 1280, 1366, 1400, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const forward = await page.getByTestId("bar-forward").boundingBox();
    const slower = await page.getByTestId("slower").boundingBox();
    expect(forward!.x + forward!.width).toBeLessThanOrEqual(slower!.x);
    const source = await page.locator(".transport-source").boundingBox();
    const back = await page.getByTestId("bar-back").boundingBox();
    expect(source!.x + source!.width).toBeLessThanOrEqual(back!.x);
  }
});

test("the log can still be found when the last song is deleted", async ({ player: page }) => {
  const day = new Date().toISOString().slice(0, 10);
  const streak = {
    days: 1,
    since: day,
    playedToday: true,
    restDays: 2,
    comeback: null,
    best: 1,
    total: 1,
    rested: [],
  };
  const songs = [{ songId: null, title: null, ms: 600_000 }];
  const log = { days: [{ day, ms: 600_000 }], songs, streak };
  await page.route(/\/api\/songs$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/practice\?/, (route) => route.fulfill({ json: log }));
  await page.goto("/");
  await expect(page.getByTestId("library-empty")).toBeVisible();
  await page.getByTestId("practice-link").getByRole("link").click();
  await expect(page.getByTestId("practice-song")).toContainText("Deleted songs");
});
