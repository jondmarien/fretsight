import { describe, expect, test } from "bun:test";
import { clampRange, crossedEnd, rangeAround, rangeTimes } from "../src/lib/player/loop.ts";
import { barIndexAt, stepBar } from "../src/lib/player/timeline.ts";

const bars = [0, 2000, 4000, 6000].map((startMs) => ({ startMs, endMs: startMs + 2000 }));
const sections = [
  { id: "a", name: "Intro", startBar: 0, endBar: 1 },
  { id: "b", name: "Verse", startBar: 1, endBar: 4 },
];

describe("choosing a loop", () => {
  test("takes the section being played", () => {
    expect(rangeAround(sections, 4, 2)).toEqual({ startBar: 1, endBar: 4 });
  });
  test("falls back to four bars, cut at the end of the song", () => {
    expect(rangeAround([], 4, 2)).toEqual({ startBar: 2, endBar: 4 });
  });
  test("always holds at least one bar inside the song", () => {
    expect(clampRange({ startBar: 9, endBar: 3 }, 4)).toEqual({ startBar: 3, endBar: 4 });
    expect(clampRange({ startBar: -2, endBar: 0 }, 4)).toEqual({ startBar: 0, endBar: 1 });
  });
  test("spans from the first bar's start to the last bar's end", () => {
    expect(rangeTimes(bars, { startBar: 1, endBar: 3 })).toEqual({ startMs: 2000, endMs: 6000 });
    expect(rangeTimes(bars, { startBar: 7, endBar: 9 })).toBeNull();
  });
});

describe("reaching the end of a loop", () => {
  const range = { startMs: 2000, endMs: 4000 };
  test("jumps back when playback runs over it", () => {
    expect(crossedEnd(range, 3990, 4010)).toBe(true);
    expect(crossedEnd(range, 3950, 3990)).toBe(false);
  });
  test("leaves someone alone who is playing beyond or before it", () => {
    expect(crossedEnd(range, 5000, 5020)).toBe(false);
    expect(crossedEnd(range, 500, 5000)).toBe(false);
  });
});

describe("moving by bars", () => {
  test("forward goes to the next bar and stops at the last", () => {
    expect(stepBar(bars, 2100, 1)).toBe(4000);
    expect(stepBar(bars, 7000, 1)).toBe(6000);
  });
  test("back restarts the bar, or goes to the one before when pressed early in the bar", () => {
    expect(stepBar(bars, 3500, -1)).toBe(2000);
    expect(stepBar(bars, 2200, -1)).toBe(0);
    expect(stepBar(bars, 100, -1)).toBe(0);
  });
  test("finds the bar at any time", () => {
    expect([0, 1999, 2000, 99_000].map((ms) => barIndexAt(bars, ms))).toEqual([0, 0, 1, 3]);
  });
});
