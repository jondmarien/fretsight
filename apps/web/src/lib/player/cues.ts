import { lastAtOrBefore } from "./timeline.ts";

/** Where timed sounds go. The real ones are Web Audio; `now` is seconds on its clock. */
export interface SoundSink {
  now(): number;
  /** Silences everything already scheduled. */
  cancel(): void;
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

/** Plays things that sit at fixed places in the recording, each scheduled shortly before it is due. */
export class Cues<T extends { ms: number }> {
  readonly #sink: SoundSink;
  /** `at` is in seconds on the sink's clock, `rate` the speed of the recording. */
  readonly #play: (cue: T, at: number, rate: number) => void;
  #scheduledUntilMs = Number.NEGATIVE_INFINITY;
  /** Set while the media clock cannot be trusted yet. */
  #begun: Beginning | null = null;
  readonly #lagS: Record<Beginning["how"], number> = { start: TYPICAL_LAG_S, jump: TYPICAL_LAG_S };

  constructor(sink: SoundSink, play: (cue: T, at: number, rate: number) => void) {
    this.#sink = sink;
    this.#play = play;
  }

  /**
   * Playback just started, or jumped, at this position. The sound follows a moment later, about as
   * late as last time. Without this the first beat of every loop would be out of step.
   */
  begin(how: Beginning["how"], positionMs: number): void {
    this.reset();
    this.#begun = { how, at: this.#sink.now(), positionMs };
  }

  /** Call often while playing. `limitMs` keeps cues past the end of a loop from sounding. */
  tick(
    cues: readonly T[],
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
    for (let i = lastAtOrBefore(cues, from, (cue) => cue.ms) + 1; i < cues.length; i++) {
      const cue = cues[i] as T;
      if (cue.ms >= to) break;
      this.#play(cue, now + Math.max(0, cue.ms - positionMs) / 1000 / rate, rate);
    }
    // Cues exactly at `to` were left out above, so they must still be ahead of the marker.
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
