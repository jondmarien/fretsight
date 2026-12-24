import { Cues, type SoundSink } from "./cues.ts";
import { lastAtOrBefore, type TimelineBeat } from "./timeline.ts";

/** Where clicks go. The real one is Web Audio; `at` is in seconds on its clock. */
export interface ClickSink extends SoundSink {
  click(at: number, accent: boolean): void;
}

/** Clicks on every real beat of the song. */
export class Metronome extends Cues<TimelineBeat> {
  constructor(sink: ClickSink) {
    super(sink, (beat, at) => sink.click(at, beat.downbeat));
  }
}

export interface CountIn {
  /** Seconds from the first click to the moment the recording starts. */
  leadS: number;
  clicks: { atS: number; accent: boolean }[];
}

const FALLBACK_BEAT_MS = 600;

/**
 * One bar of clicks that lands on the next beat of the song. Starting mid-beat still works: the
 * recording comes in early by just the part of the beat that is left.
 */
export function planCountIn(
  beats: readonly TimelineBeat[],
  positionMs: number,
  rate: number,
): CountIn {
  // A beat we are practically standing on counts as the next one.
  const next = lastAtOrBefore(beats, positionMs - 30, (beat) => beat.ms) + 1;
  const target = beats[next];
  const intervalMs = localBeatMs(beats, next);
  const count = beatsPerBar(beats, next);
  const untilTargetMs = target ? Math.max(0, target.ms - positionMs) : 0;
  const pickupMs = untilTargetMs % intervalMs;
  const leadMs = count * intervalMs - pickupMs;
  return {
    leadS: leadMs / 1000 / rate,
    clicks: Array.from({ length: count }, (_, i) => ({
      atS: (i * intervalMs) / 1000 / rate,
      accent: i === 0,
    })),
  };
}

function localBeatMs(beats: readonly TimelineBeat[], index: number): number {
  const a = beats[index] ?? beats.at(-2);
  const b = beats[index + 1] ?? beats.at(-1);
  if (!a || !b || b.ms <= a.ms) {
    const previous = beats[index - 1];
    const current = beats[index];
    if (previous && current && current.ms > previous.ms) return current.ms - previous.ms;
    return FALLBACK_BEAT_MS;
  }
  return b.ms - a.ms;
}

function beatsPerBar(beats: readonly TimelineBeat[], index: number): number {
  const start = beats.findIndex((beat, i) => i >= Math.max(0, index) && beat.downbeat);
  if (start === -1) return 4;
  const end = beats.findIndex((beat, i) => i > start && beat.downbeat);
  if (end === -1) return Math.min(8, Math.max(2, beats.length - start));
  // Six quick beats still make a sensible count-in; longer bars would keep the player waiting.
  return Math.min(8, Math.max(2, end - start));
}
