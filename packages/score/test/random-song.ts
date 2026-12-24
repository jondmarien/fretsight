import {
  type Arrangement,
  type ArrangementId,
  type Bar,
  barTicks,
  type ChordEvent,
  type SongAnalysis,
  type TabBeat,
  type TabNote,
} from "@fretsight/schema";
import { TUNING_PRESETS } from "../src/index.ts";

/** Small seeded generator (mulberry32), so that a failure can be repeated from its seed. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const METERS = [
  [4, 4],
  [3, 4],
  [2, 4],
  [5, 4],
  [6, 4],
  [7, 4],
  [6, 8],
  [9, 8],
  [12, 8],
  [7, 8],
  [5, 8],
  [3, 8],
  [2, 2],
  [3, 2],
  [1, 4],
  [6, 16],
  [13, 16],
  [32, 2],
] as const;
const SYMBOLS = ["C", "F#m7", "Bb/D", "N.C.", "G7(b9,#11)", "C#m7b5", "Asus4", "E°", "Dø"];
const ARRANGEMENTS: ArrangementId[] = ["original", "simple-picking", "simple-strumming"];

/** A valid song that uses everything the schema allows, on a grid of `grid` ticks. */
export function randomSong(seed: number, grid = 240): SongAnalysis {
  const random = seeded(seed);
  const int = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
  const maybe = (chance: number): boolean => random() < chance;
  let ids = 0;
  const id = (): string => `x${ids++}`;

  const tuning = maybe(0.6)
    ? pick(TUNING_PRESETS)
    : {
        id: "custom",
        name: 'My "odd" \\ tuning',
        strings: Array.from({ length: 6 }, () => int(24, 84)),
      };
  const capo = int(0, 11);

  let time = 0;
  const bars: Bar[] = Array.from({ length: int(1, 8) }, (_, index) => {
    const [numerator, denominator] = pick(METERS);
    const startMs = time;
    const beatsMs = Array.from({ length: numerator }, () => {
      const at = time;
      time += int(100, 900);
      return at;
    });
    return { index, startMs, endMs: time, beatsMs, numerator, denominator, filler: maybe(0.1) };
  });

  const spans = (length: number): [tick: number, ticks: number][] => {
    const found: [number, number][] = [];
    let tick = 0;
    while (tick < length) {
      const steps = (length - tick) / grid;
      const ticks = int(1, maybe(0.2) ? steps : Math.min(steps, 8)) * grid;
      if (maybe(0.75)) found.push([tick, ticks]);
      tick += ticks;
    }
    return found;
  };

  const note = (string: number): TabNote => {
    const fret = int(0, 24);
    return {
      id: id(),
      string,
      fret,
      midi: tuning.strings[string - 1]! + capo + fret,
      confidence: random(),
      finger: pick(["p", "i", "m", "a", null]),
      technique: maybe(0.3)
        ? pick(["hammer", "pull", "slide", "bend", "mute", "harmonic"] as const)
        : null,
      letRing: maybe(0.5),
      edited: maybe(0.1),
    };
  };
  const beat = ([tick, durationTicks]: [number, number]): TabBeat => {
    const strings = [1, 2, 3, 4, 5, 6].filter(() => maybe(0.4)).sort(() => random() - 0.5);
    return {
      id: id(),
      tick,
      durationTicks,
      notes: strings.map(note),
      strum: pick(["down", "up", null, null]),
    };
  };
  const chords: ChordEvent[] = bars.flatMap((bar) =>
    spans(barTicks(bar)).map(([tick, durationTicks]) => ({
      id: id(),
      bar: bar.index,
      tick,
      durationTicks,
      symbol: pick(SYMBOLS),
      confidence: random(),
      shape: maybe(0.5) ? Array.from({ length: 6 }, () => (maybe(0.3) ? null : int(0, 14))) : null,
      edited: false,
    })),
  );

  return {
    schemaVersion: 1,
    title: "Random",
    artist: null,
    durationMs: time,
    tempoBpm: int(20, 400) + 0.125,
    key: null,
    bars,
    syncPoints: [
      ...bars.map((bar) => ({ barIndex: bar.index, position: 0, ms: bar.startMs })),
      { barIndex: bars.length - 1, position: 1, ms: time },
    ],
    syncOffsetMs: 0,
    sections: [{ id: id(), name: "A | B", startBar: bars.length - 1, endBar: bars.length }],
    chords,
    tuning,
    capo,
    transpose: 0,
    suggestions: [],
    arrangements: ARRANGEMENTS.map((name): Arrangement => ({
      id: name,
      name,
      bars: bars.map((bar) => ({
        index: bar.index,
        beats: spans(barTicks(bar)).map(beat),
      })),
    })),
    provenance: { pipeline: "fixture", workerVersion: "0", stages: [], warnings: [] },
  };
}
