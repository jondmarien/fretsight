import type { Tuning } from "@fretsight/schema";

/** Compares what sounds, not ids: a custom tuning may well be a preset typed by hand. */
export const sameTuning = (a: Tuning, b: Tuning): boolean =>
  a.strings.every((midi, i) => midi === b.strings[i]);

export const capoText = (capo: number): string => (capo === 0 ? "no capo" : `capo ${capo}`);
