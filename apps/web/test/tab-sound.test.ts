import type { SongAnalysis } from "@fretsight/schema";
import { expect, test } from "bun:test";
import { frequencyOf, pluckString } from "../src/lib/player/pluck.ts";
import { tabSounds } from "../src/lib/player/tab-sound.ts";
import { demoSong } from "./demo-song.ts";

const RATE = 44_100;

/** The lag at which a signal looks most like itself is the length of one vibration. */
function measuredFrequency(samples: Float32Array, near: number): number {
  const part = samples.subarray(RATE * 0.2, RATE * 0.4);
  const scoreAt = (lag: number): number => {
    let sum = 0;
    for (let i = 0; i + lag < part.length; i++) sum += (part[i] ?? 0) * (part[i + lag] ?? 0);
    return sum;
  };
  const middle = Math.round(RATE / near);
  const lags = Array.from({ length: 9 }, (_, i) => middle - 4 + i);
  const best = lags.reduce((a, b) => (scoreAt(b) > scoreAt(a) ? b : a));
  return RATE / best;
}

test("a plucked string has the right pitch and dies away", () => {
  for (const midi of [40, 52, 64]) {
    const { samples, playbackRate } = pluckString(midi, RATE);
    const cents =
      1200 *
      Math.log2((measuredFrequency(samples, frequencyOf(midi)) * playbackRate) / frequencyOf(midi));
    // One sample of lag is up to 13 cents at the top, so this is as exact as the measurement.
    expect(Math.abs(cents)).toBeLessThan(15);
    const loudness = (from: number): number =>
      Math.sqrt(samples.subarray(from, from + 4000).reduce((sum, v) => sum + v * v, 0) / 4000);
    expect(loudness(0)).toBeGreaterThan(0.05);
    expect(loudness(80_000)).toBeLessThan(loudness(0) / 3);
  }
});

test("the tab sounds in order, at the time and in the key of the recording", () => {
  const song = demoSong();
  const sounds = tabSounds(song, "original");
  const notes = song.arrangements[0]?.bars.flatMap((b) => b.beats.flatMap((beat) => beat.notes));
  expect(sounds).toHaveLength(notes?.length ?? 0);
  expect(sounds[0]).toMatchObject({ ms: song.bars[1]?.startMs });
  expect(sounds.every((s, i) => i === 0 || s.ms >= (sounds[i - 1]?.ms ?? 0))).toBe(true);

  const moved: SongAnalysis = { ...song, transpose: 2, syncOffsetMs: 100 };
  const [first, shifted] = [sounds[0], tabSounds(moved, "original")[0]];
  expect(shifted?.midi).toBe((first?.midi ?? 0) - 2);
  expect(shifted?.ms).toBe((first?.ms ?? 0) + 100);
});

test("a strum crosses the strings one after the other, downwards from the lowest", () => {
  const song = demoSong();
  const strums = song.arrangements.find((a) => a.id === "simple-strumming");
  const beat = strums?.bars.flatMap((b) => b.beats).find((b) => b.strum === "down");
  const chord = tabSounds(song, "simple-strumming").slice(0, beat?.notes.length);
  expect(chord.length).toBeGreaterThan(2);
  expect(chord.map((s) => s.midi)).toEqual(chord.map((s) => s.midi).sort((a, b) => a - b));
  expect(new Set(chord.map((s) => s.ms)).size).toBe(chord.length);
});
