import type { TabBar } from "@fretsight/schema";

/** Frets from the lowest to the highest fretted note one hand can hold. */
export const MAX_SPAN = 4;
const FINGERS = 4;

/** Plain-English reasons why a hand could not play these bars. Empty = playable. */
export function findUnplayable(bars: TabBar[]): string[] {
  const problems: string[] = [];
  for (const bar of bars) {
    for (const beat of bar.beats) {
      const fretted = beat.notes.map((note) => note.fret).filter((fret) => fret > 0);
      if (fretted.length === 0) continue;
      const lowest = Math.min(...fretted);
      const span = Math.max(...fretted) - lowest;
      const at = `Bar ${bar.index + 1}`;
      if (span > MAX_SPAN) problems.push(`${at} needs a stretch of ${span} frets.`);
      // One finger can bar every note on the lowest fret.
      const fingers = 1 + fretted.filter((fret) => fret > lowest).length;
      if (fingers > FINGERS) problems.push(`${at} needs ${fingers} fingers at once.`);
    }
  }
  return problems;
}
