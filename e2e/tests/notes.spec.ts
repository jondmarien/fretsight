import type { Page } from "@playwright/test";
import { expect, saved, scoreReady, test } from "../helpers.ts";

/** Strings and frets of the original version, bar by bar, as the server has them. */
async function storedNotes(page: Page): Promise<string[]> {
  const id = page.url().split("/").pop();
  const song = (await (await page.request.get(`/api/songs/${id}`)).json()) as {
    analysis: {
      arrangements: {
        id: string;
        bars: { beats: { notes: { string: number; fret: number }[] }[] }[];
      }[];
    };
  };
  const original = song.analysis.arrangements.find((a) => a.id === "original")!;
  return original.bars.flatMap((bar) =>
    bar.beats.map((beat) =>
      beat.notes
        .map((note) => `${note.string}:${note.fret}`)
        .toSorted()
        .join(" "),
    ),
  );
}

test("a note can be moved, deleted and added, and every step undone", async ({
  songPage: page,
}) => {
  const before = await storedNotes(page);
  await page.getByTestId("toggle-edit").click();
  await page.getByTestId("pick-note").click();
  await expect(page.getByTestId("note-editor")).toBeVisible();

  await saved(page, () => page.getByTestId("note-fret-more").click());
  const moved = await storedNotes(page);
  expect(moved.filter((beat, i) => beat !== before[i])).toHaveLength(1);

  await saved(page, () => page.getByTestId("note-delete").click());
  const count = (beats: string[]): number => beats.join(" ").split(" ").filter(Boolean).length;
  expect(count(await storedNotes(page))).toBe(count(before) - 1);

  await expect(page.getByTestId("add-note-editor")).toBeVisible();
  await page.getByTestId("add-note-fret-more").click();
  await saved(page, () => page.getByTestId("add-note").click());
  expect(count(await storedNotes(page))).toBe(count(before));

  for (let step = 0; step < 3; step++) await saved(page, () => page.getByTestId("undo").click());
  expect(await storedNotes(page)).toEqual(before);
  await expect(page.getByTestId("undo")).toBeDisabled();

  await saved(page, () => page.getByTestId("redo").click());
  expect(await storedNotes(page)).toEqual(moved);
  await page.reload();
  await scoreReady(page);
  expect(await storedNotes(page)).toEqual(moved);
});

test("an edit that could not be saved is kept and can be sent again", async ({
  songPage: page,
}) => {
  await page.getByTestId("toggle-edit").click();
  let online = false;
  await page.route(/\/api\/songs\/[\w-]+$/, (route) =>
    route.request().method() === "PATCH" && !online ? route.abort() : route.fallback(),
  );
  await page.getByTestId("sync-later").click();
  await expect(page.getByTestId("save-state")).toHaveText("Not saved");
  await expect(page.getByTestId("sync-offset")).toContainText("10");

  online = true;
  await saved(page, () => page.getByTestId("edit-retry").click());
  await page.reload();
  await scoreReady(page);
  await page.getByTestId("toggle-edit").click();
  await expect(page.getByTestId("sync-offset")).toContainText("10");
});
