import { describe, expect, test } from "bun:test";
import { midi } from "@coderline/alphatab";
import type { SongAnalysis } from "@fretsight/schema";
import { beatTimes, chordAt, locate, timeOf, toAlphaTex, toFlatSyncPoints } from "../src/index.ts";
import { randomSong } from "./random-song.ts";
import { loadDemo, parseTex } from "./support.ts";

const shifted = (syncOffsetMs: number): SongAnalysis => ({ ...loadDemo(), syncOffsetMs });

describe("toFlatSyncPoints", () => {
  test("uses alphaTab's field names and applies the offset", () => {
    const points = toFlatSyncPoints(shifted(100));
    expect(points).toHaveLength(18);
    expect(points[1]).toEqual({
      barIndex: 1,
      barOccurence: 0,
      barPosition: 0,
      millisecondOffset: 1350,
    });
    expect(points.at(-1)).toMatchObject({ barIndex: 16, barPosition: 1, millisecondOffset: 41350 });
  });

  test("keeps later points exact when the offset cuts off the start", () => {
    const points = toFlatSyncPoints(shifted(-2000));
    // At 1 ms the recording is at 2001 ms of the score: 751 of the 2500 ms in bar 1.
    expect(points.slice(0, 3)).toEqual([
      { barIndex: 0, barOccurence: 0, barPosition: 0, millisecondOffset: 0 },
      { barIndex: 1, barOccurence: 0, barPosition: 0.3004, millisecondOffset: 1 },
      { barIndex: 2, barOccurence: 0, barPosition: 0, millisecondOffset: 1750 },
    ]);
  });

  test("always moves forward from zero or later, whatever the offset", () => {
    for (let seed = 0; seed < 100; seed++) {
      const song = randomSong(seed);
      for (const syncOffsetMs of [-10_000, -1234.5678, -0.5, 0, 0.0004, 10_000]) {
        const points = toFlatSyncPoints({ ...song, syncOffsetMs });
        expect(points.length).toBeGreaterThan(1);
        points.forEach((point, i) => {
          const previous = points[i - 1];
          expect(point.millisecondOffset).toBeGreaterThan(previous?.millisecondOffset ?? -1);
          expect(point.barIndex + point.barPosition).toBeGreaterThan(
            previous ? previous.barIndex + previous.barPosition : -1,
          );
        });
      }
    }
  });

  test("gives alphaTab a finite, positive tempo everywhere", () => {
    for (const offset of [-2000, 0, 500]) {
      const score = parseTex(toAlphaTex(shifted(offset)));
      for (const point of midi.MidiFileGenerator.generateSyncPoints(score).slice(0, -1)) {
        expect(point.syncBpm).toBeGreaterThan(0);
        expect(Number.isFinite(point.syncBpm)).toBe(true);
      }
    }
  });
});

describe("locate and timeOf", () => {
  test.each([
    [0, { bar: 0, beat: 0, tick: 0 }],
    [1250, { bar: 1, beat: 0, tick: 0 }],
    [1562.5, { bar: 1, beat: 0, tick: 480 }],
    [1875, { bar: 1, beat: 1, tick: 960 }],
    [3749.9, { bar: 1, beat: 3, tick: 3839 }],
    [-50, { bar: 0, beat: 0, tick: 0 }],
    [99_999, { bar: 16, beat: 3, tick: 3840 }],
  ])("%p ms", (ms, expected) => expect(locate(loadDemo(), ms)).toEqual(expected));

  test("apply the offset", () => {
    expect(locate(shifted(200), 1450)).toEqual({ bar: 1, beat: 0, tick: 0 });
    expect(timeOf(shifted(200), 1, 960)).toBe(2075);
    expect(timeOf(shifted(-2000), 1, 0)).toBe(0);
  });

  test("follow beats of uneven length", () => {
    const song = loadDemo();
    song.bars[1]!.beatsMs = [1250, 1550, 2500, 3125];
    expect(timeOf(song, 1, 480)).toBe(1400);
    expect(locate(song, 2025)).toEqual({ bar: 1, beat: 1, tick: 1440 });
  });

  test("undo each other on every sixteenth of random songs", () => {
    for (let seed = 0; seed < 50; seed++) {
      const song = randomSong(seed);
      for (const bar of song.bars)
        for (let tick = 0; tick < (bar.numerator * 3840) / bar.denominator; tick += 240)
          expect(locate(song, timeOf(song, bar.index, tick))).toMatchObject({
            bar: bar.index,
            tick,
          });
    }
  });

  test("timeOf refuses a bar that does not exist", () =>
    expect(() => timeOf(loadDemo(), 17, 0)).toThrow(RangeError));
});

test("chordAt gives the sounding chord, and null between chords", () => {
  const song = loadDemo();
  expect(chordAt(song, 500)).toBeNull();
  expect(chordAt(song, 1250)?.symbol).toBe("A");
  expect(chordAt(song, 3749)?.symbol).toBe("A");
  expect(chordAt(song, 3750)?.symbol).toBe("E");
  expect(chordAt(song, 60_000)).toBeNull();
});

describe("beatTimes", () => {
  test("lists every beat with its place in the bar", () => {
    const beats = beatTimes(loadDemo());
    expect(beats).toHaveLength(68);
    expect(beats[0]).toEqual({ ms: 0, bar: 0, beat: 0, filler: true });
    expect(beats[5]).toEqual({ ms: 1875, bar: 1, beat: 1, filler: false });
  });

  test("drops beats moved before the start of the audio", () =>
    expect(beatTimes(shifted(-700))[0]).toEqual({ ms: 237.5, bar: 0, beat: 3, filler: true }));
});
