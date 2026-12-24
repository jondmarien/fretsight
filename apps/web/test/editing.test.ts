import { expect, test } from "bun:test";
import { applyEdits } from "@fretsight/score";
import { inverseOf } from "../src/lib/edit/inverse.ts";
import { highestFret, samePitchPositions } from "../src/lib/edit/positions.ts";
import { demoSong } from "./demo-song.ts";

test("undoing a chord change brings every diagram back", () => {
  const song = demoSong();
  expect(song.chords.some((chord) => chord.shape)).toBe(true);
  for (const { id, symbol, shape } of song.chords) {
    const edits = [{ type: "setChord" as const, chordId: id, symbol: "Ebm7b5" }];
    const undone = applyEdits(applyEdits(song, edits), inverseOf(song, edits));
    expect(undone.chords.find((chord) => chord.id === id)).toMatchObject({ symbol, shape });
  }
});

test("a capo takes its frets off the end of the neck", () => {
  const { tuning } = demoSong();
  expect(highestFret(5)).toBe(highestFret(0) - 5);
  const highest = { id: "n", midi: (tuning.strings[0] ?? 0) + highestFret(0) };
  expect(samePitchPositions({ tuning, capo: 0 }, { notes: [] }, highest)).toHaveLength(1);
  expect(
    samePitchPositions({ tuning, capo: 5 }, { notes: [] }, { ...highest, midi: highest.midi + 1 }),
  ).toEqual([]);
});
