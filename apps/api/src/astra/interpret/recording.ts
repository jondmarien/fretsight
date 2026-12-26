import type { InterpretRequest } from "@fretsight/schema";
import type { Passage } from "./passages.ts";

// The worker sends the recording as bare 16-bit mono samples, so any part of it can be cut out here
// without a decoder. The numbers are part of the contract in `packages/schema/src/worker.ts`.

export const SAMPLE_RATE = 16_000;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_MS = (SAMPLE_RATE * BYTES_PER_SAMPLE) / 1000;
/** Longer songs are checked without their sound. */
const LONGEST_MS = 20 * 60_000;
/** Kept before the first beat and after the last one. Every minute costs money, also a silent one. */
const EDGE_MS = 5000;
/** OpenAI bills about 1,230 tokens for a minute, measured on 2026-12-25. This leaves some room. */
const TOKENS_PER_MINUTE = 1500;

export const maxRecordingBytes = (maxDurationMs: number): number =>
  Math.min(maxDurationMs, LONGEST_MS) * BYTES_PER_MS;

/** The most that OpenAI can count for a piece of sound. */
export const audioTokens = (samples: Uint8Array): number =>
  Math.ceil((samples.byteLength / BYTES_PER_MS / 60_000) * TOKENS_PER_MINUTE);

export interface Clip {
  samples: Uint8Array;
  /** When each beat falls, in seconds from the start of the clip. */
  beatTimes: string;
}

/** The sound of a passage and the bars around it. Null if the recording does not reach that far. */
export function clipOf(
  recording: Uint8Array,
  { beatsMs }: InterpretRequest,
  { contextStart, contextEnd }: Passage,
): Clip | null {
  const first = beatsMs[contextStart] ?? 0;
  const last = beatsMs[contextEnd - 1] ?? first;
  const from = Math.round(contextStart === 0 ? Math.max(0, first - EDGE_MS) : first);
  const to = Math.round(beatsMs[contextEnd] ?? last + EDGE_MS);
  const whole = recording.byteLength - (recording.byteLength % BYTES_PER_SAMPLE);
  const samples = recording.subarray(from * BYTES_PER_MS, Math.min(to * BYTES_PER_MS, whole));
  // Sound that stops before the notes do belongs to something else.
  if (samples.byteLength < (last - from) * BYTES_PER_MS) return null;
  const beatTimes = beatsMs
    .slice(contextStart, contextEnd)
    .map((ms, i) => `${contextStart + i}:${((ms - from) / 1000).toFixed(2)}`)
    .join(" ");
  return { samples, beatTimes };
}
