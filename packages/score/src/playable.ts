import type { TabBar, TabBeat } from "@fretsight/schema";

/** Frets from the lowest to the highest fretted note one hand can hold. */
export const MAX_SPAN = 4;
const FINGERS = 4;

/**
 * One finger can bar every note on the lowest fret, but it would silence an open string between them,
 * so then it takes one finger for each side.
 */
function fingersNeeded({ notes }: TabBeat, lowest: number): number {
  let fingers = notes.filter((note) => note.fret > lowest).length;
  let isBarred = false;
  for (const { fret } of notes.toSorted((a, b) => a.string - b.string)) {
    if (fret === 0) isBarred = false;
    else if (fret === lowest && !isBarred) {
      fingers += 1;
      isBarred = true;
    }
  }
  return fingers;
}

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
      const fingers = fingersNeeded(beat, lowest);
      if (fingers <= FINGERS) continue;
      const withFullBarre = 1 + fretted.filter((fret) => fret > lowest).length;
      const reason =
        withFullBarre <= FINGERS ? ", because an open string cannot ring under a barre" : "";
      problems.push(`${at} needs ${fingers} fingers at once${reason}.`);
    }
  }
  return problems;
}
