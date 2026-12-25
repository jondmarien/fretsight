import { expect, test } from "bun:test";
import { demoSong } from "./demo-song.ts";
import { barShareAt, lyricLineAt, placeLyrics } from "../src/lib/score/lyrics.ts";

/** Two rows of music, 10 seconds and 1000 pixels each. */
const rows = [
  { left: 0, right: 1000, top: 100 },
  { left: 0, right: 1000, top: 300 },
];
const spotOf = (ms: number) => ({
  row: Math.min(1, Math.floor(ms / 10_000)),
  x: (ms % 10_000) / 10,
});

test("a line starts under its beat and has room until the next one", () => {
  const lines = [
    { atMs: 1000, text: "one two" },
    { atMs: 4000, text: "three" },
    { atMs: 6000, text: "" },
    { atMs: 12_000, text: "four" },
  ];
  expect(placeLyrics(lines, rows, spotOf)).toEqual([
    { line: 0, text: "one two", left: 100, top: 100, width: 300 },
    { line: 1, text: "three", left: 400, top: 100, width: 200 },
    { line: 3, text: "four", left: 200, top: 300, width: 800 },
  ]);
});

test("a line over the end of a row goes on in the next one, in the same proportion", () => {
  const lines = [
    { atMs: 9000, text: "a b c d" },
    { atMs: 11_000, text: "e" },
  ];
  expect(placeLyrics(lines, rows, spotOf).map(({ text, left, top }) => [text, left, top])).toEqual([
    ["a b", 900, 100],
    ["c d", 0, 300],
    ["e", 100, 300],
  ]);
});

test("a long break after a line does not pull its words apart", () => {
  const lines = [
    { atMs: 5000, text: "a b" },
    { atMs: 19_000, text: "c" },
  ];
  expect(placeLyrics(lines, rows, spotOf)[0]).toMatchObject({ text: "a b", width: 500 });
  expect(placeLyrics([{ atMs: 0, text: "a" }], [], () => null)).toEqual([]);
});

test("a line is marked while it is sung, and not through the break after it", () => {
  const lines = [
    { atMs: 1000, text: "a b" },
    { atMs: 2000, text: "c d" },
    { atMs: 9000, text: "e" },
  ];
  const marked = [0, 1000, 1999, 2000, 3399, 3400, 9000].map((ms) => lyricLineAt(lines, ms));
  expect(marked).toEqual([-1, 0, 0, 1, 1, -1, 2]);
});

test("a moment is found by the measured beats, not by an even split of the bar", () => {
  const song = demoSong();
  const bar = {
    ...song.bars[0]!,
    index: 0,
    startMs: 0,
    endMs: 4000,
    beatsMs: [0, 800, 2000, 3000],
  };
  const uneven = { bars: [bar], syncOffsetMs: 0 };
  expect(barShareAt(uneven, 800)).toEqual({ bar: 0, share: 0.25 });
  expect(barShareAt(uneven, 1400)?.share).toBeCloseTo(0.375, 2);
  expect(barShareAt({ bars: [bar], syncOffsetMs: 100 }, 900)?.share).toBe(0.25);
  expect(barShareAt({ bars: [], syncOffsetMs: 0 }, 900)).toBeNull();
});
