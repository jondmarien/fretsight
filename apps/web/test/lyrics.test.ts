import { expect, test } from "bun:test";
import { demoSong } from "./demo-song.ts";
import {
  barShareAt,
  fitLyrics,
  lyricLineAt,
  lyricWordAt,
  placeLyrics,
} from "../src/lib/score/lyrics.ts";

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
    { line: 0, text: "one two", firstWord: 0, left: 100, top: 100, width: 300 },
    { line: 1, text: "three", firstWord: 0, left: 400, top: 100, width: 200 },
    { line: 3, text: "four", firstWord: 0, left: 200, top: 300, width: 800 },
  ]);
});

test("a line over the end of a row goes on in the next one, in the same proportion", () => {
  const lines = [
    { atMs: 9000, text: "a b c d" },
    { atMs: 11_000, text: "e" },
  ];
  expect(
    placeLyrics(lines, rows, spotOf).map(({ text, firstWord, left, top }) => [
      text,
      firstWord,
      left,
      top,
    ]),
  ).toEqual([
    ["a b", 0, 900, 100],
    ["c d", 2, 0, 300],
    ["e", 0, 100, 300],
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

test("a line right after a short one moves over instead of lying on top of it", () => {
  const lines = [
    { atMs: 1000, text: "Hello" },
    { atMs: 1100, text: "again" },
    { atMs: 5000, text: "later" },
  ];
  const [first, second, third] = placeLyrics(lines, rows, spotOf);
  expect(first?.left).toBe(100);
  expect(second?.left).toBeCloseTo(150.4);
  expect(second!.left + second!.width).toBeCloseTo(500);
  expect(third?.left).toBe(500);
  // Larger words need more room.
  expect(placeLyrics(lines, rows, spotOf, 2)[1]?.left).toBeCloseTo(200.8);
});

test("the words of a line are marked one after the other, long ones for longer", () => {
  const lines = [
    { atMs: 1000, text: "a wonderful b" },
    { atMs: 2400, text: "c" },
  ];
  const at = (ms: number) => lyricWordAt(lines, lyricLineAt(lines, ms), ms);
  expect([0, 1000, 1199, 1200, 2199, 2200, 2399, 2400].map(at)).toEqual([-1, 0, 0, 1, 1, 2, 2, 0]);
});

test("measured word times are used where there are any", () => {
  const lines = [{ atMs: 1000, text: "a b c", wordsMs: [1000, 1100, 6000] }];
  const at = (ms: number) => lyricWordAt(lines, lyricLineAt(lines, ms), ms);
  expect([1000, 1099, 1100, 5999, 6000, 6699, 6700].map(at)).toEqual([0, 0, 1, 1, 2, 2, -1]);
});

test("a word stands in the row it is sung in, however the line is spread over the page", () => {
  const lines = [
    { atMs: 9000, text: "a b c d", wordsMs: [9000, 9100, 9200, 10_500] },
    { atMs: 11_000, text: "e" },
  ];
  expect(
    placeLyrics(lines, rows, spotOf).map(({ text, firstWord, top }) => [text, firstWord, top]),
  ).toEqual([
    ["a b c", 0, 100],
    ["d", 3, 300],
    ["e", 0, 300],
  ]);
});

test("words at the end of a row stay on the page", () => {
  const lines = [
    { atMs: 9300, text: "unforgettable" },
    { atMs: 9600, text: "go" },
  ];
  const [first, second] = placeLyrics(lines, rows, spotOf);
  expect(second!.left + second!.width).toBeLessThanOrEqual(1000);
  expect(second!.width).toBeGreaterThan(20);
  expect(first!.left + first!.width).toBeLessThanOrEqual(second!.left);
  expect(first!.width).toBeGreaterThan(110);
});

/** Bars of one second. */
const barOf = (ms: number) => Math.floor(ms / 1000);
const NINE_WORDS = "nine words that are sung in just one bar";

test("rows stay as they are when the words fit under them", () => {
  const lines = [
    { atMs: 0, text: "one two" },
    { atMs: 5000, text: "three" },
  ];
  expect(fitLyrics(lines, barOf, [250, 250, 250, 250, 250, 250], 1000)).toEqual({
    textLines: 2,
    rowStarts: [],
  });
  expect(fitLyrics([], barOf, [250], 1000)).toEqual({ textLines: 2, rowStarts: [] });
});

test("fewer bars go in a row when their words need more room", () => {
  // Two lines of 20 letters, about 181 pixels, in every bar of 100.
  const lines = [0, 1, 2, 3, 4, 5, 6].map((bar) => ({ atMs: bar * 1000, text: NINE_WORDS }));
  const bars = [100, 100, 100, 100, 100, 100];
  expect(fitLyrics(lines, barOf, bars, 600)).toEqual({ textLines: 2, rowStarts: [3] });
  expect(fitLyrics(lines, barOf, bars, 400)).toEqual({ textLines: 2, rowStarts: [2, 4] });
  // Bars full of notes still count.
  expect(fitLyrics(lines, barOf, [500, 100, 100, 100, 100, 100], 600).rowStarts).toEqual([2, 5]);
});

test("words too many for a whole row get more lines", () => {
  const lines = [
    { atMs: 0, text: NINE_WORDS },
    { atMs: 1000, text: "" },
  ];
  expect(fitLyrics(lines, barOf, [100, 100], 150).textLines).toBe(3);
  // Nothing helps a word that is longer than the page.
  const endless = [{ atMs: 0, text: "o".repeat(200) }];
  expect(fitLyrics(endless, barOf, [100, 100], 150)).toEqual({ textLines: 5, rowStarts: [1] });
});

test("crowded lines share a row without overlapping", () => {
  const lines = [0, 8700, 9300].map((atMs) => ({ atMs, text: NINE_WORDS }));
  const pieces = placeLyrics([...lines, { atMs: 9900, text: "" }], rows, spotOf);
  expect(pieces).toHaveLength(3);
  for (const [i, { left, width }] of pieces.entries()) {
    expect(left + width).toBeLessThanOrEqual((pieces[i + 1]?.left ?? 1000) + 0.001);
    // Enough for two lines of 20 letters.
    expect(width).toBeGreaterThan(180);
  }
});
