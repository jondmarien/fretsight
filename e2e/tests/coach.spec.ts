import type { Page } from "@playwright/test";
import { expect, saved, scoreReady, test } from "../helpers.ts";

/** Answers in place of Astra, so that nothing is asked of OpenAI and nothing is paid. */
async function fakeAstra(page: Page): Promise<void> {
  await page.route(/\/api\/astra$/, (route) =>
    route.fulfill({
      json: {
        source: "own",
        keyHint: "test",
        spentUsd: 0.5,
        capUsd: null,
        problem: null,
        sendsAudio: true,
      },
    }),
  );
  await page.route(/\/api\/songs\/[\w-]+\/coach$/, async (route) => {
    const { revision } = route.request().postDataJSON() as { revision: number };
    const id = route.request().url().split("/").at(-2);
    const song = (await (await page.request.get(`/api/songs/${id}`)).json()) as {
      analysis: { chords: { id: string }[] };
    };
    const edit = { type: "setChord", chordId: song.analysis.chords[0]!.id, symbol: "Bm7" };
    await route.fulfill({
      json: {
        text: "Try a softer first chord.",
        proposal: { summary: "A softer first chord.", revision, edits: [edit] },
        costUsd: 0.03,
      },
    });
  });
}

async function firstChord(page: Page): Promise<string> {
  const id = page.url().split("/").pop();
  const song = (await (await page.request.get(`/api/songs/${id}`)).json()) as {
    analysis: { chords: { symbol: string }[] };
  };
  return song.analysis.chords[0]!.symbol;
}

test("without a key the coach says how to get one", async ({ songPage: page }) => {
  await page.getByTestId("toggle-coach").click();
  await expect(page.getByTestId("coach-off")).toBeVisible();
  await page.getByTestId("coach-off").getByRole("link").click();
  await expect(page).toHaveURL(/settings/);
});

test("a proposal changes nothing until it is accepted, and can be taken back", async ({
  songPage: page,
}) => {
  await fakeAstra(page);
  await page.reload();
  await scoreReady(page);
  const before = await firstChord(page);

  await page.getByTestId("toggle-coach").click();
  await page.getByTestId("coach-input").fill("Something softer?");
  await page.getByTestId("coach-ask").click();
  await expect(page.getByTestId("coach-answer")).toHaveText("Try a softer first chord.");

  await page.getByTestId("proposal-preview").click();
  await expect(page.getByTestId("preview-bar")).toBeVisible();
  await page.getByTestId("preview-discard").click();
  await expect(page.getByTestId("preview-bar")).toHaveCount(0);
  expect(await firstChord(page)).toBe(before);

  await page.getByTestId("proposal-preview").click();
  await saved(page, () => page.getByTestId("preview-accept").click());
  expect(await firstChord(page)).toBe("Bm7");
  await saved(page, () => page.getByTestId("proposal-undo").click());
  expect(await firstChord(page)).toBe(before);
});
