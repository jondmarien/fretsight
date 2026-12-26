/**
 * Writes `fixtures/demo-song.json`: a small original piece used by tests in every package and by
 * the fixture worker. Deterministic, so a changed file means a changed generator.
 */
import {
  type Arrangement,
  type Bar,
  type ChordEvent,
  GRID_TICKS,
  type PickingFinger,
  type SongAnalysis,
  SongAnalysisSchema,
  type TabBeat,
  type TabNote,
} from "../src/index.ts";

const TUNING = { id: "standard", name: "Standard", strings: [64, 59, 55, 50, 45, 40] };
const CAPO = 2;
const BPM = 96;
const BEAT_MS = 60_000 / BPM;
const BAR_MS = BEAT_MS * 4;
const LEAD_IN_MS = 1_250;
const BAR_TICKS = 3840;

/** Shapes relative to the capo, string 1 to 6, with the chord that actually sounds. */
const SHAPES = {
  G: { sounds: "A", frets: [3, 0, 0, 0, 2, 3], bass: 6 },
  D: { sounds: "E", frets: [2, 3, 2, 0, null, null], bass: 4 },
  Em: { sounds: "F#m", frets: [0, 0, 0, 2, 2, 0], bass: 6 },
  C: { sounds: "D", frets: [0, 1, 0, 2, 3, null], bass: 5 },
} as const;
type ShapeName = keyof typeof SHAPES;

const VERSE: ShapeName[] = ["G", "D", "Em", "C"];
const CHORUS: ShapeName[] = ["C", "G", "D", "Em"];
/** Index 0 is the silent lead-in bar. */
const PROGRESSION: (ShapeName | null)[] = [
  null,
  ...VERSE,
  ...VERSE,
  ...CHORUS,
  ...VERSE.slice(0, 3),
  "G",
];
const CHORUS_BARS = [9, 13] as const;

const bars: Bar[] = PROGRESSION.map((_, index) => {
  const startMs = index === 0 ? 0 : LEAD_IN_MS + (index - 1) * BAR_MS;
  const endMs = LEAD_IN_MS + index * BAR_MS;
  const beat = (endMs - startMs) / 4;
  return {
    index,
    startMs,
    endMs,
    beatsMs: [0, 1, 2, 3].map((b) => startMs + b * beat),
    numerator: 4,
    denominator: 4,
    filler: index === 0,
  };
});

const makeNote = (
  id: string,
  string: number,
  fret: number,
  finger: PickingFinger | null,
): TabNote => ({
  id,
  string,
  fret,
  midi: TUNING.strings[string - 1]! + CAPO + fret,
  confidence: 0.9,
  finger,
  technique: null,
  letRing: true,
  edited: false,
});

type Pluck = readonly [step: number, string: "bass" | "alt" | number, finger: PickingFinger];
const FULL_PATTERN: Pluck[] = [
  [0, "bass", "p"],
  [0, 1, "a"],
  [2, 3, "i"],
  [4, "alt", "p"],
  [5, 2, "m"],
  [6, 3, "i"],
  [8, "bass", "p"],
  [9, 1, "a"],
  [10, 3, "i"],
  [12, "alt", "p"],
  [13, 2, "m"],
  [14, 3, "i"],
];
const SIMPLE_PATTERN: Pluck[] = [
  [0, "bass", "p"],
  [2, 3, "i"],
  [4, 2, "m"],
  [6, 1, "a"],
  [8, "alt", "p"],
  [10, 3, "i"],
  [12, 2, "m"],
  [14, 1, "a"],
];

function picking(prefix: string, pattern: Pluck[]): Arrangement["bars"] {
  return PROGRESSION.map((name, index) => {
    if (!name) return { index, beats: [] };
    const shape = SHAPES[name];
    const steps = [...new Set(pattern.map(([step]) => step))].toSorted((a, b) => a - b);
    const beats = steps.map((step, s): TabBeat => {
      const notes = pattern
        .filter(([at]) => at === step)
        .map(([, target, finger], n) => {
          const string = target === "bass" ? shape.bass : target === "alt" ? 4 : target;
          return makeNote(
            `${prefix}-${index}-${step}-${n}`,
            string,
            shape.frets[string - 1] ?? 0,
            finger,
          );
        });
      const end = steps[s + 1] ?? 16;
      return {
        id: `${prefix}-${index}-${step}`,
        tick: step * GRID_TICKS,
        durationTicks: (end - step) * GRID_TICKS,
        notes,
        strum: null,
      };
    });
    return { index, beats };
  });
}

/** D, D-U, -U-D-U: the common eight-note folk strum. */
const STRUM: readonly (readonly [step: number, length: number, "down" | "up"])[] = [
  [0, 4, "down"],
  [4, 2, "down"],
  [6, 4, "up"],
  [10, 2, "up"],
  [12, 2, "down"],
  [14, 2, "up"],
];
const strumming: Arrangement["bars"] = PROGRESSION.map((name, index) => {
  if (!name) return { index, beats: [] };
  const beats = STRUM.map(([step, length, strum]): TabBeat => ({
    id: `s-${index}-${step}`,
    tick: step * GRID_TICKS,
    durationTicks: length * GRID_TICKS,
    strum,
    notes: SHAPES[name].frets.flatMap((fret, i) =>
      fret === null ? [] : [makeNote(`s-${index}-${step}-${i}`, i + 1, fret, null)],
    ),
  }));
  return { index, beats };
});

const chords = PROGRESSION.flatMap((name, bar): ChordEvent[] =>
  name
    ? [
        {
          id: `c-${bar}`,
          bar,
          tick: 0,
          durationTicks: BAR_TICKS,
          symbol: SHAPES[name].sounds,
          confidence: 0.92,
          shape: [...SHAPES[name].frets],
          edited: false,
        },
      ]
    : [],
);

const last = bars.at(-1)!;
const song: SongAnalysis = {
  schemaVersion: 1,
  title: "Porch Light",
  artist: "Plucksight Demo",
  durationMs: last.endMs,
  tempoBpm: BPM,
  key: { tonic: "A", mode: "major", confidence: 0.88 },
  bars,
  syncPoints: [
    ...bars.map((bar) => ({ barIndex: bar.index, position: 0, ms: bar.startMs })),
    { barIndex: last.index, position: 1, ms: last.endMs },
  ],
  syncOffsetMs: 0,
  sections: [
    { id: "sec-0", name: "Intro", startBar: 0, endBar: 1 },
    { id: "sec-1", name: "Verse", startBar: 1, endBar: CHORUS_BARS[0] },
    { id: "sec-2", name: "Chorus", startBar: CHORUS_BARS[0], endBar: CHORUS_BARS[1] },
    { id: "sec-3", name: "Outro", startBar: CHORUS_BARS[1], endBar: bars.length },
  ],
  chords,
  tuning: TUNING,
  capo: CAPO,
  transpose: 0,
  suggestions: [
    {
      tuning: TUNING,
      capo: 2,
      score: 94,
      playable: 1,
      reasons: ["Every chord is an open shape", "Uses 5 open strings in most bars"],
      shapes: ["G", "D", "Em", "C"],
    },
    {
      tuning: TUNING,
      capo: 0,
      score: 71,
      playable: 1,
      reasons: ["No capo needed", "F#m needs a barre"],
      shapes: ["A", "E", "F#m", "D"],
    },
    {
      tuning: { id: "drop-d", name: "Drop D", strings: [64, 59, 55, 50, 45, 38] },
      capo: 0,
      score: 58,
      playable: 1,
      reasons: ["Low D rings under the D chord"],
      shapes: ["A", "E", "F#m", "D"],
    },
  ],
  arrangements: [
    { id: "original", name: "Original", bars: picking("o", FULL_PATTERN) },
    { id: "simple-picking", name: "Simple picking", bars: picking("p", SIMPLE_PATTERN) },
    { id: "simple-strumming", name: "Simple strumming", bars: strumming },
  ],
  provenance: {
    pipeline: "fixture",
    workerVersion: "0.1.0",
    stages: [
      { stage: "all", implementation: "fixture", version: "1", device: null, durationMs: 0 },
    ],
    warnings: [],
  },
};

await Bun.write(
  new URL("../../../fixtures/demo-song.json", import.meta.url),
  `${JSON.stringify(SongAnalysisSchema.parse(song), null, 1)}\n`,
);
