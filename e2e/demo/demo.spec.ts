import { existsSync, readdirSync, readFileSync } from "node:fs";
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

test("the preview plays the selected chord and stops at the end of the excerpt", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play from C" }).click();
  await expect(page.getByRole("button", { name: "Pause preview" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play from C" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByRole("button", { name: "Play preview" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play from G" })).toHaveAttribute(
    "aria-current",
    "true",
  );
});

for (const width of [1280, 390, 320]) {
  test(`the guided verse controls real playback at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
    await page.goto("/");
    const fits = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    await fits();
    await page.getByTestId("start-tour").click();
    const action = page.getByTestId("tour-action");
    const scoreFits = async () => {
      const score = page.getByTestId("score");
      await expect(score).toBeInViewport();
      await expect.poll(() => score.evaluate((el) => el.clientHeight)).toBeGreaterThan(175);
    };
    await scoreFits();
    await expect(page.getByTestId("score-sheet").locator("svg").first()).toBeVisible();
    await action.click();
    await expect.poll(() => playedSeconds(page)).toBeGreaterThan(1.5);
    await action.press("Enter");
    await expect(page.getByTestId("source-select")).toHaveValue("guitar");
    await expect(action).toBeEnabled();
    await expect(action).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("loop")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("transport")).toContainText("75%");
    await scoreFits();
    await action.click();
    await expect(page.getByTestId("source-select")).toHaveValue("guitarless");
    await expect(page.getByTestId("arrangement-strumming")).toHaveAttribute("aria-pressed", "true");
    await scoreFits();
    await expect(page.locator(".at-cursor-bar")).toBeInViewport({ ratio: 0.9 });
    await fits();
    await expect(page.getByTestId("play")).toBeInViewport();
    await page.getByRole("button", { name: "Previous step" }).click();
    await expect(page.getByTestId("source-select")).toHaveValue("guitar");
    await action.click();
    await action.click();
    await expect(page.getByTestId("demo-guide")).toHaveCount(0);
    await expect(page.getByTestId("toggle-coach")).toBeInViewport();
    await expect(page.getByTestId("loop")).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("source-select")).toHaveValue("original");
    await expect(page.getByTestId("transport")).toContainText("100%");
    await expect(page.getByTestId("arrangement-original")).toHaveAttribute("aria-pressed", "true");
  });
}

test("the first audible track of each exercise starts on the opening chord", async ({ page }) => {
  await page.goto("/");
  // The deck uses detached Audio elements. Observe real playback, including any quiet warm-up.
  const starts = await page.evaluateHandle(() => {
    const events: { url: string; time: number; audible: boolean }[] = [];
    window.Audio = new Proxy(Audio, {
      construct(Track, args: [src?: string]) {
        const audio = new Track(...args);
        audio.addEventListener("playing", () => {
          events.push({
            url: audio.currentSrc,
            time: audio.currentTime,
            audible: !audio.muted && audio.volume > 0.01,
          });
        });
        return audio;
      },
    });
    return events;
  });
  await page.getByTestId("start-tour").click();
  const action = page.getByTestId("tour-action");
  for (const kind of ["original", "guitar", "guitar", "guitarless"]) {
    await starts.evaluate((events) => events.splice(0));
    await action.click();
    await expect.poll(() => starts.evaluate((events) => events.length)).toBeGreaterThan(0);
    const first = await starts.evaluate((events) => events[0]!);
    expect(first.url).toContain("/" + kind + "-");
    expect(first.audible).toBe(true);
    expect(first.time).toBeCloseTo(1.25, 1);
  }
});

test("the tour is optional and can be closed without changing the mix", async ({ page }) => {
  await openSong(page);
  await expect(page.getByTestId("demo-guide")).toHaveCount(0);
  await page.goto("/");
  await page.getByTestId("start-tour").click();
  await page.getByTestId("tour-action").click();
  await page.getByTestId("tour-action").click();
  await page.getByRole("button", { name: "Exit tour" }).click();
  await expect(page.getByTestId("demo-guide")).toHaveCount(0);
  await expect(page.getByTestId("source-select")).toHaveValue("guitar");
});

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

test("the static demo page shares the README poster without running JavaScript", () => {
  const html = readFileSync(join(ASSETS, "dist-demo/index.html"), "utf8");
  expect(html).toContain('property="og:image" content="https://www.plucksight.app/plucksight.png"');
  expect(html).toContain('name="twitter:card" content="summary_large_image"');
  const poster = readFileSync(join(ASSETS, "dist-demo/plucksight.png"));
  expect(poster.readUInt32BE(16)).toBe(1200);
  expect(poster.readUInt32BE(20)).toBe(630);
  expect(poster.equals(readFileSync(join(ASSETS, "../../docs/assets/demo/plucksight.png")))).toBe(
    true,
  );
});

test("nothing of the demo is in the normal app", () => {
  expect(readFileSync(join(ASSETS, "dist/index.html"), "utf8")).not.toContain("plucksight.app");
  expect(existsSync(join(ASSETS, "dist/plucksight.png"))).toBe(false);
  const files = (folder: string) => readdirSync(join(ASSETS, folder, "assets"));
  const isDemo = (file: string) => /^(demo-|server-)|\.m4a$/.test(file);
  expect(files("dist-demo").filter(isDemo).length).toBeGreaterThan(4);
  expect(files("dist").filter(isDemo)).toEqual([]);
});
