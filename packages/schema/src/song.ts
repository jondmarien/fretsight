import { z } from "zod";

/** Musical time resolution: ticks per quarter note (same as alphaTab). */
export const TICKS_PER_QUARTER = 960;
/** Analysis is quantized to sixteenth notes. */
export const GRID_TICKS = 240;
export const SCHEMA_VERSION = 1;
export const MAX_FRET = 24;
export const MAX_CAPO = 11;

const id = z.string().min(1).max(64);
const ms = z.number().min(0);
const ticks = z.int().min(0);
const midi = z.int().min(0).max(127);
const confidence = z.number().min(0).max(1);

export const TuningSchema = z
  .strictObject({
    /** Preset id such as `standard`, or `custom`. */
    id: z.string().min(1).max(40),
    name: z.string().min(1).max(60),
    /** Open-string MIDI pitches without capo, from string 1 (highest) to string 6 (lowest). */
    strings: z.array(z.int().min(24).max(84)).length(6),
  })
  .meta({ id: "Tuning" });

export const CapoSchema = z.int().min(0).max(MAX_CAPO);

export const BarSchema = z
  .strictObject({
    index: z.int().min(0),
    startMs: ms,
    endMs: ms,
    /** Audio time of each beat in the bar; length equals `numerator`. */
    beatsMs: z.array(ms).min(1).max(32),
    numerator: z.int().min(1).max(32),
    denominator: z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16)]),
    /**
     * True for silent lead-in or tail bars added so the cursor has somewhere to be while the music
     * has not started or has ended.
     */
    filler: z.boolean(),
  })
  .meta({ id: "Bar" });

export const SyncPointSchema = z
  .strictObject({
    barIndex: z.int().min(0),
    /** Position inside the bar, 0 to 1. The final point is the last bar at 1. */
    position: z.number().min(0).max(1),
    ms,
  })
  .meta({ id: "SyncPoint" });

export const SectionSchema = z
  .strictObject({
    id,
    name: z.string().min(1).max(60),
    startBar: z.int().min(0),
    /** Exclusive. */
    endBar: z.int().min(1),
  })
  .meta({ id: "Section" });

export const ChordSymbolSchema = z
  .string()
  .max(24)
  .regex(/^(N\.C\.|[A-G](#|b)?[A-Za-z0-9#+()\-,°ø]*(\/[A-G](#|b)?)?)$/, "Not a chord symbol");

/** One fret per string, string 1 to 6; null = not played. */
export const ChordShapeSchema = z.array(z.int().min(0).max(MAX_FRET).nullable()).length(6);

export const ChordEventSchema = z
  .strictObject({
    id,
    bar: z.int().min(0),
    tick: ticks,
    durationTicks: z.int().min(1),
    /** Sounding chord, e.g. `Bm7`, `D/F#`, or `N.C.` for no chord. */
    symbol: ChordSymbolSchema,
    confidence,
    /** Frets relative to the capo, string 1 to 6; null = not played. */
    shape: ChordShapeSchema.nullable(),
    edited: z.boolean(),
  })
  .meta({ id: "ChordEvent" });

export const TechniqueSchema = z.enum(["hammer", "pull", "slide", "bend", "mute", "harmonic"]);
export const PickingFingerSchema = z.enum(["p", "i", "m", "a"]);

export const TabNoteSchema = z
  .strictObject({
    id,
    string: z.int().min(1).max(6),
    fret: z.int().min(0).max(MAX_FRET),
    /** Sounding pitch. Always equals `tuning.strings[string - 1] + capo + fret`. */
    midi,
    confidence,
    finger: PickingFingerSchema.nullable(),
    /** How this note itself is reached or played: `hammer` sits on the note that is hammered on. */
    technique: TechniqueSchema.nullable(),
    letRing: z.boolean(),
    edited: z.boolean(),
  })
  .meta({ id: "TabNote" });

export const TabBeatSchema = z
  .strictObject({
    id,
    /** Offset from the bar start. */
    tick: ticks,
    durationTicks: z.int().min(1),
    /** Empty = rest. At most one note per string. */
    notes: z.array(TabNoteSchema).max(6),
    strum: z.enum(["down", "up"]).nullable(),
  })
  .meta({ id: "TabBeat" });

export const TabBarSchema = z
  .strictObject({
    index: z.int().min(0),
    /** Sorted, non-overlapping. Gaps are rests. */
    beats: z.array(TabBeatSchema).max(128),
  })
  .meta({ id: "TabBar" });

export const ArrangementIdSchema = z.enum(["original", "simple-picking", "simple-strumming"]);

export const ArrangementSchema = z
  .strictObject({
    id: ArrangementIdSchema,
    name: z.string().min(1).max(60),
    /** One entry per song bar, in order. */
    bars: z.array(TabBarSchema),
  })
  .meta({ id: "Arrangement" });

export const TuningSuggestionSchema = z
  .strictObject({
    tuning: TuningSchema,
    capo: CapoSchema,
    /** Higher is easier. Comparable only within one song. */
    score: z.number().min(0).max(100),
    /** Share of notes that fit on the neck with this setup. */
    playable: confidence,
    /** Short plain-English reasons, best first. */
    reasons: z.array(z.string().max(160)).max(5),
    /** Chord shapes as fingered relative to the capo, e.g. `G`, `C`, `Em`. */
    shapes: z.array(z.string().max(24)).max(12),
  })
  .meta({ id: "TuningSuggestion" });

export const StageRecordSchema = z
  .strictObject({
    stage: z.string().min(1).max(40),
    implementation: z.string().min(1).max(80),
    version: z.string().max(40),
    device: z.string().max(20).nullable(),
    durationMs: ms,
  })
  .meta({ id: "StageRecord" });

/** Shape only. Use `SongAnalysisSchema` to also check the musical invariants. */
export const SongAnalysisShape = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    title: z.string().min(1).max(200),
    artist: z.string().max(200).nullable(),
    durationMs: ms,
    tempoBpm: z.number().min(20).max(400),
    key: z
      .strictObject({
        tonic: z.string().regex(/^[A-G](#|b)?$/),
        mode: z.enum(["major", "minor"]),
        confidence,
      })
      .nullable(),
    bars: z.array(BarSchema).min(1).max(2000),
    syncPoints: z.array(SyncPointSchema).min(2).max(4000),
    /** User nudge added to every sync point when it is applied, never baked in. */
    syncOffsetMs: z.number().min(-10_000).max(10_000),
    sections: z.array(SectionSchema).max(100),
    chords: z.array(ChordEventSchema).max(8000),
    tuning: TuningSchema,
    capo: CapoSchema,
    /** Semitones the written music was moved from the recording. Audio is never transposed. */
    transpose: z.int().min(-12).max(12),
    suggestions: z.array(TuningSuggestionSchema).max(5),
    arrangements: z.array(ArrangementSchema).length(3),
    provenance: z.strictObject({
      pipeline: z.enum(["real", "fixture"]),
      workerVersion: z.string().max(40),
      stages: z.array(StageRecordSchema).max(20),
      warnings: z.array(z.string().max(300)).max(20),
    }),
  })
  .meta({ id: "SongAnalysis" });

export type Tuning = z.infer<typeof TuningSchema>;
export type Bar = z.infer<typeof BarSchema>;
export type SyncPoint = z.infer<typeof SyncPointSchema>;
export type Section = z.infer<typeof SectionSchema>;
export type ChordEvent = z.infer<typeof ChordEventSchema>;
export type Technique = z.infer<typeof TechniqueSchema>;
export type PickingFinger = z.infer<typeof PickingFingerSchema>;
export type TabNote = z.infer<typeof TabNoteSchema>;
export type TabBeat = z.infer<typeof TabBeatSchema>;
export type TabBar = z.infer<typeof TabBarSchema>;
export type ArrangementId = z.infer<typeof ArrangementIdSchema>;
export type Arrangement = z.infer<typeof ArrangementSchema>;
export type TuningSuggestion = z.infer<typeof TuningSuggestionSchema>;
export type SongAnalysis = z.infer<typeof SongAnalysisShape>;

export const barTicks = (bar: Pick<Bar, "numerator" | "denominator">): number =>
  (bar.numerator * TICKS_PER_QUARTER * 4) / bar.denominator;

/** Musical invariants JSON Schema cannot express. Returns one message per problem. */
export function findSongProblems(song: SongAnalysis): string[] {
  const problems: string[] = [];
  const add = (message: string): void => void problems.push(message);

  song.bars.forEach((bar, i) => {
    if (bar.index !== i) add(`bars[${i}].index is ${bar.index}`);
    if (bar.endMs <= bar.startMs) add(`bars[${i}] ends before it starts`);
    if (bar.beatsMs.length !== bar.numerator) add(`bars[${i}] has the wrong number of beats`);
    const next = song.bars[i + 1];
    if (next && Math.abs(next.startMs - bar.endMs) > 1)
      add(`bars[${i}] does not meet the next bar`);
  });

  song.syncPoints.forEach((point, i) => {
    if (point.barIndex >= song.bars.length) add(`syncPoints[${i}] is past the last bar`);
    const previous = song.syncPoints[i - 1];
    if (!previous) return;
    if (point.ms <= previous.ms) add(`syncPoints[${i}] does not move forward in time`);
    if (point.barIndex + point.position <= previous.barIndex + previous.position)
      add(`syncPoints[${i}] does not move forward in the score`);
  });

  for (const [i, section] of song.sections.entries()) {
    if (section.endBar <= section.startBar || section.endBar > song.bars.length)
      add(`sections[${i}] has an invalid range`);
  }

  for (const [i, chord] of song.chords.entries()) {
    const bar = song.bars[chord.bar];
    if (!bar) add(`chords[${i}] is past the last bar`);
    else if (chord.tick + chord.durationTicks > barTicks(bar))
      add(`chords[${i}] overflows its bar`);
  }

  const ids = new Set(song.arrangements.map((a) => a.id));
  if (ids.size !== 3) add("arrangements must contain each id once");

  for (const arrangement of song.arrangements) {
    if (arrangement.bars.length !== song.bars.length)
      add(`${arrangement.id} has ${arrangement.bars.length} bars, song has ${song.bars.length}`);
    for (const [b, tabBar] of arrangement.bars.entries()) {
      const at = `${arrangement.id} bar ${b}`;
      const bar = song.bars[b];
      if (tabBar.index !== b) add(`${at} has index ${tabBar.index}`);
      let end = 0;
      for (const beat of tabBar.beats) {
        if (beat.tick < end) add(`${at} has overlapping beats`);
        end = beat.tick + beat.durationTicks;
        if (bar && end > barTicks(bar)) add(`${at} overflows`);
        if (new Set(beat.notes.map((n) => n.string)).size !== beat.notes.length)
          add(`${at} has two notes on one string`);
        for (const note of beat.notes) {
          const open = song.tuning.strings[note.string - 1];
          if (open === undefined || note.midi !== open + song.capo + note.fret)
            add(`${at} note ${note.id} pitch does not match its string and fret`);
        }
      }
    }
  }
  return problems;
}

export const SongAnalysisSchema = SongAnalysisShape.superRefine((song, ctx) => {
  for (const message of findSongProblems(song).slice(0, 20))
    ctx.addIssue({ code: "custom", message });
});
