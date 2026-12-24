import { expect, test } from "bun:test";
import { beatAt, flipString, noteAt } from "../src/index.ts";
import { loadDemo } from "./support.ts";

test("converts alphaTab's strings, which count from the lowest", () => {
  const song = loadDemo();
  expect(noteAt(song, "original", { bar: 1, beat: 0, string: 1 })?.id).toBe("o-1-0-0");
  expect(noteAt(song, "original", { bar: 1, beat: 0, string: 6 })?.id).toBe("o-1-0-1");
  expect(noteAt(song, "original", { bar: 1, beat: 0, string: 3 })).toBeNull();
  expect([1, 2, 3, 4, 5, 6].map(flipString)).toEqual([6, 5, 4, 3, 2, 1]);
});

test("counts rests and tied parts, which alphaTab shows as beats of their own", () => {
  const song = loadDemo();
  const bar = song.arrangements[0]!.bars[1]!;
  const [first, second] = bar.beats;
  // A sixteenth rest, five sixteenths written as two tied notes, then a gap before the next beat.
  bar.beats = [
    { ...first!, tick: 240, durationTicks: 1200 },
    { ...second!, tick: 1920, durationTicks: 1920 },
  ];
  const ids = [0, 1, 2, 3, 4].map((beat) => beatAt(song, "original", { bar: 1, beat })?.id ?? null);
  expect(ids).toEqual([null, first!.id, first!.id, null, second!.id]);
});

test("gives nothing outside the song", () => {
  const song = loadDemo();
  expect(beatAt(song, "original", { bar: 99, beat: 0 })).toBeNull();
  expect(beatAt(song, "original", { bar: 1, beat: 99 })).toBeNull();
});
