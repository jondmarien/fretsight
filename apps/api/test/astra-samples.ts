import type { InterpretRequest } from "@fretsight/schema";

const BEAT_MS = 500;

export const note = (startMs: number, midi: number, confidence: number, lengthMs = 200) => ({
  startMs,
  endMs: startMs + lengthMs,
  midi,
  confidence,
});

/** Measurements at 120 bpm in 4/4. */
export const evidence = ({
  beats,
  notes = [],
  chords = [],
}: { beats: number } & Partial<Pick<InterpretRequest, "notes" | "chords">>): InterpretRequest => ({
  durationMs: beats * BEAT_MS,
  beatsMs: Array.from({ length: beats }, (_, i) => i * BEAT_MS),
  downbeats: Array.from({ length: Math.ceil(beats / 4) }, (_, i) => i * 4),
  notes,
  chords,
});

/** An interpretation as Astra writes it. */
export const reply = (changes: object = {}) => ({
  chords: ["0 G"],
  falseNotes: [],
  sections: [],
  tuning: null,
  style: null,
  tips: [],
  ...changes,
});
