/** Closer than this nobody hears a difference. */
export const IN_TUNE_CENTS = 5;
/** Enough to ride out a wrong reading at the moment of the pluck. */
const KEPT = 5;
/** Readings in a row that have to be right before a string counts as tuned. */
const STEADY = 4;

export interface Reading {
  /** Place in the list of strings. */
  string: number;
  /** Hundredths of a semitone. Below 0 is too low. */
  cents: number;
  /** In tune, and staying there. */
  tuned: boolean;
}

const midiOf = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Turns pitches into something calm enough to turn a peg by. */
export class Tuner {
  readonly #strings: readonly number[];
  /** The string someone picked by hand, or null to go by the nearest one. */
  readonly #picked: number | null;
  #string = -1;
  #recent: number[] = [];
  #steady = 0;

  constructor(strings: readonly number[], picked: number | null) {
    this.#strings = strings;
    this.#picked = picked;
  }

  hear(hz: number): Reading {
    const midi = midiOf(hz);
    const off = (string: number): number => Math.abs(midi - (this.#strings[string] ?? 0));
    const string =
      this.#picked ?? this.#strings.reduce((best, _, i) => (off(i) < off(best) ? i : best), 0);
    if (string !== this.#string) {
      this.#string = string;
      this.#recent = [];
      this.#steady = 0;
    }
    this.#recent = [...this.#recent, (midi - (this.#strings[string] ?? 0)) * 100].slice(-KEPT);
    const cents = median(this.#recent);
    this.#steady = Math.abs(cents) <= IN_TUNE_CENTS ? this.#steady + 1 : 0;
    return { string, cents, tuned: this.#steady >= STEADY };
  }

  /** The string has rung out. The next pluck starts afresh. */
  rest(): void {
    this.#recent = [];
    this.#steady = 0;
  }
}
