import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { playedSeconds } from "../helpers.ts";

const ASSETS = join(import.meta.dirname, "../../apps/web");

/** The promise of the demo: it talks to nobody, and the browser finds nothing to complain about. */
function watch(page: Page, baseURL: string): string[] {
  const problems: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (["blob:", "data:"].includes(url.protocol)) return;
    if (url.origin !== baseURL || url.pathname.startsWith("/api") || request.method() !== "GET")
      problems.push(`${request.method()} ${request.url()}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  return problems;
}

let problems: string[] = [];
test.beforeEach(({ page, baseURL }) => {
  problems = watch(page, baseURL ?? "");
});
test.afterEach(() => expect(problems).toEqual([]));

async function openSong(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("open-demo-song").click();
  await expect(page.getByTestId("score-sheet").locator("svg").first()).toBeVisible();
}

test("from the front page to a song that plays", async ({ page }) => {
  await openSong(page);
  await expect(page.getByTestId("demo-bar")).toContainText("Nothing here is saved");
  await expect(page.getByTestId("song-title")).toHaveText("Porch Light");
  await expect(page.getByTestId("play")).toBeEnabled();
  await page.getByTestId("play").click();
  await expect.poll(() => playedSeconds(page)).toBeGreaterThan(0);
  // Every version of the recording is there.
  for (const source of ["instrumental", "guitarless", "guitar"]) {
    await page.getByTestId(`source-${source}`).click();
    const at = await playedSeconds(page);
    await expect.poll(() => playedSeconds(page)).toBeGreaterThan(at);
  }
});

test("an edit works, and a new visit starts afresh", async ({ page }) => {
  await openSong(page);
  await page.getByTestId("open-about").click();
  const title = page.getByRole("dialog").getByRole("textbox").first();
  await title.fill("My version");
  await page.getByRole("dialog").getByRole("button", { name: /save/i }).click();
  await expect(page.getByTestId("song-title")).toHaveText("My version");
  await page.reload();
  await expect(page.getByTestId("song-title")).toHaveText("Porch Light");
});

test("what the browser itself keeps is forgotten too, but not light or dark", async ({ page }) => {
  await openSong(page);
  await page.getByTestId("other-shapes").click();
  await page.getByTestId("shapes-dialog").getByTestId("shape-card").nth(1).click();
  await page.keyboard.press("Escape");
  const kept = () => page.evaluate(() => Object.keys(localStorage).toSorted());
  await page.evaluate(() => localStorage.setItem("fretsight-theme", "dark"));
  expect((await kept()).length).toBeGreaterThan(1);
  await page.reload();
  await expect(page.getByTestId("play")).toBeEnabled();
  expect(await kept()).toEqual(["fretsight-theme"]);
  await page.getByTestId("other-shapes").click();
  await expect(page.getByTestId("shapes-dialog").getByTestId("shape-card").first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("the bar on top leaves the whole player on the screen", async ({ page }) => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(size);
    await openSong(page);
    const { scroll, view } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      view: window.innerHeight,
    }));
    expect(scroll).toBeLessThanOrEqual(view);
    const bar = await page.getByTestId("demo-bar").evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(bar).toBeLessThanOrEqual(0);
  }
});

test("what needs a server says so, and pages about accounts lead home", async ({ page }) => {
  await openSong(page);
  await page.getByTestId("toggle-coach").click();
  await expect(page.getByTestId("coach-off")).toContainText("In your own copy");
  await page.getByTestId("coach-close").click();
  await page.getByTestId("open-tuning").click();
  await page.getByTestId("tuning-select").selectOption({ index: 1 });
  await page.getByTestId("rearrange-apply").click();
  await expect(page.getByRole("alert")).toContainText("This demo cannot do that");
  for (const path of ["/settings", "/new", "/sign-in", "/sign-up", "/invites"]) {
    await page.goto(path);
    await expect(page.getByTestId("open-demo-song")).toBeVisible();
    await expect(page).toHaveURL(/:\d+\/$/);
  }
});

test("nothing of the demo is in the normal app", () => {
  const files = (folder: string) => readdirSync(join(ASSETS, folder, "assets"));
  const isDemo = (file: string) => /^(demo-|server-)|\.m4a$/.test(file);
  expect(files("dist-demo").filter(isDemo).length).toBeGreaterThan(4);
  expect(files("dist").filter(isDemo)).toEqual([]);
});
