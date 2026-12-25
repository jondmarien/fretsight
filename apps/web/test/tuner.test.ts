import { expect, test } from "bun:test";
import { pluckString } from "../src/lib/player/pluck.ts";
import { pitchOf, rangeFor } from "../src/lib/tuner/pitch.ts";
import { Tuner } from "../src/lib/tuner/tuner.ts";

const RATE = 48_000;
const hzOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
/** Standard tuning, string 1 first. */
const STANDARD = [64, 59, 55, 50, 45, 40];
const RANGE = rangeFor(STANDARD, RATE);

/** A plucked string, detuned by some cents, with as much hum and hiss as asked for. */
function string(midi: number, cents: number, noise = 0, length = 4096): Float32Array {
  const { samples, playbackRate } = pluckString(midi, RATE);
  const step = playbackRate * 2 ** (cents / 1200);
  let seed = 1;
  return Float32Array.from({ length }, (_, i) => {
    const at = 5000 + i * step;
    const [a = 0, b = 0] = samples.subarray(Math.floor(at), Math.floor(at) + 2);
    seed = (seed * 16_807) % 2_147_483_647;
    const hiss = seed / 1_073_741_823 - 1;
    return a + (b - a) * (at % 1) + noise * (hiss + Math.sin((2 * Math.PI * 50 * i) / RATE));
  });
}

test.each([36, 40, 45, 50, 55, 59, 64])("hears string %d within one cent", (midi) => {
  for (const cents of [-40, -7, 0, 12, 45]) {
    const heard = pitchOf(string(midi, cents), RATE, RANGE) ?? 0;
    expect(Math.abs(1200 * Math.log2(heard / hzOf(midi)) - cents)).toBeLessThan(1);
  }
});

test("copes with some hum and hiss, and hears nothing in silence or noise", () => {
  const heard = pitchOf(string(40, 0, 0.02), RATE, RANGE) ?? 0;
  expect(Math.abs(1200 * Math.log2(heard / hzOf(40)))).toBeLessThan(2);
  expect(pitchOf(new Float32Array(4096), RATE, RANGE)).toBeNull();
  let seed = 7;
  const hiss = Float32Array.from({ length: 4096 }, () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 1_073_741_823 - 1;
  });
  expect(pitchOf(hiss, RATE, RANGE)).toBeNull();
});

test("finds the string by itself, unless one was picked", () => {
  const flatA = hzOf(45 - 0.3);
  expect(new Tuner(STANDARD, null).hear(flatA)).toMatchObject({ string: 4, tuned: false });
  expect(new Tuner(STANDARD, null).hear(flatA).cents).toBeCloseTo(-30, 5);
  // A string that is far too low is nearer to its neighbour, so its own button has to win.
  expect(new Tuner(STANDARD, 4).hear(hzOf(42)).cents).toBeCloseTo(-300, 5);
});

test("a string is in tune once it stays there, and one wrong reading does not matter", () => {
  const tuner = new Tuner(STANDARD, null);
  const tuned = [40, 40, 41, 40, 40].map((midi) => tuner.hear(hzOf(midi)).tuned);
  expect(tuned).toEqual([false, false, false, true, true]);
  tuner.rest();
  expect(tuner.hear(hzOf(40)).tuned).toBe(false);
});

test("hears the lowest and the highest string a custom tuning can have", () => {
  // C1 to C6, each a semitone off in both directions.
  const range = rangeFor([84, 24], RATE);
  expect(range.samples).toBeLessThanOrEqual(8192);
  for (const midi of [24, 28, 84])
    for (const cents of [-100, 0, 100]) {
      const heard = pitchOf(string(midi, cents, 0, range.samples), RATE, range) ?? 0;
      expect(Math.abs(1200 * Math.log2(heard / hzOf(midi)) - cents)).toBeLessThan(5);
    }
  expect(RANGE.samples).toBe(4096);
});
