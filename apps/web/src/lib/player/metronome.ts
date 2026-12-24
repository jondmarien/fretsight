import { lastAtOrBefore, type TimelineBeat } from "./timeline.ts";

/** Where clicks go. The real one is Web Audio; `now` and `at` are seconds on its clock. */
export interface ClickSink {
  now(): number;
  click(at: number, accent: boolean): void;
  /** Silences everything already scheduled. */
  cancel(): void;
  resume(): Promise<void>;
}

/** Far enough ahead to survive a busy main thread, close enough to follow a speed change. */
const LOOKAHEAD_S = 0.15;

/** Until this long after a start or jump, the reported position runs ahead of the sound. */
const SETTLE_S = 0.08;
/** What the first start and the first jump are assumed to take. Later ones use what we measured. */
const TYPICAL_LAG_S = 0.045;
const MAX_LAG_S = 0.25;

interface Beginning {
  how: "start" | "jump";
  at: number;
  positionMs: number;
}

/** Schedules a click on every real beat of the song shortly before it is due. */
export class Metronome {
  readonly #sink: ClickSink;
  #scheduledUntilMs = Number.NEGATIVE_INFINITY;
  /** Set while the media clock cannot be trusted yet. */
  #begun: Beginning | null = null;
  readonly #lagS: Record<Beginning["how"], number> = { start: TYPICAL_LAG_S, jump: TYPICAL_LAG_S };

  constructor(sink: ClickSink) {
    this.#sink = sink;
  }

  /**
   * Playback just started, or jumped, at this position. The sound follows a moment later, about as
   * late as last time. Without this the first beat of every loop would be out of step.
   */
  begin(how: Beginning["how"], positionMs: number): void {
    this.reset();
    this.#begun = { how, at: this.#sink.now(), positionMs };
  }

  /** Call often while playing. `limitMs` keeps clicks past the end of a loop from sounding. */
  tick(
    beats: readonly TimelineBeat[],
    reportedMs: number,
    rate: number,
    limitMs = Number.POSITIVE_INFINITY,
  ): void {
    const now = this.#sink.now();
    const earliestMs = this.#begun?.positionMs ?? reportedMs;
    const positionMs = this.#begun ? this.#settle(this.#begun, now, reportedMs, rate) : reportedMs;
    const from = Math.max(this.#scheduledUntilMs, earliestMs - 1);
    const to = Math.min(positionMs + LOOKAHEAD_S * 1000 * rate, limitMs);
    if (to <= from) return;
    for (let i = lastAtOrBefore(beats, from, (beat) => beat.ms) + 1; i < beats.length; i++) {
      const beat = beats[i] as TimelineBeat;
      if (beat.ms >= to) break;
      this.#sink.click(now + Math.max(0, beat.ms - positionMs) / 1000 / rate, beat.downbeat);
    }
    // Beats exactly at `to` were left out above, so they must still be ahead of the marker.
    this.#scheduledUntilMs = to - 0.001;
  }

  /** Forgets and silences what was planned. */
  reset(): void {
    this.#scheduledUntilMs = Number.NEGATIVE_INFINITY;
    this.#begun = null;
    this.#sink.cancel();
  }

  /** The expected position while the clock settles, then the real one, learning from the gap. */
  #settle(begun: Beginning, now: number, reportedMs: number, rate: number): number {
    const elapsed = now - begun.at;
    if (elapsed < SETTLE_S)
      return begun.positionMs + (elapsed - this.#lagS[begun.how]) * 1000 * rate;
    const lag = elapsed - (reportedMs - begun.positionMs) / 1000 / rate;
    if (lag >= 0 && lag <= MAX_LAG_S) this.#lagS[begun.how] = lag;
    this.#begun = null;
    return reportedMs;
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
