import type { TabBar, TabBeat } from "@fretsight/schema";

const FINGERS = 4;

/**
 * `findUnplayable` lets one finger hold every note on the lowest fret. That finger would silence an
 * open string between them, so then it takes one finger for each side.
 */
function fingersNeeded({ notes }: TabBeat): number {
  const fretted = notes.filter((note) => note.fret > 0);
  const lowest = Math.min(...fretted.map((note) => note.fret));
  let fingers = fretted.filter((note) => note.fret > lowest).length;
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

/** Plain-English reasons, like those of `findUnplayable`, for bars it does not object to. */
export const findBlockedStrings = (bars: TabBar[]): string[] =>
  bars.flatMap((bar) =>
    bar.beats
      .map(fingersNeeded)
      .filter((fingers) => fingers > FINGERS)
      .map(
        (fingers) =>
          `Bar ${bar.index + 1} needs ${fingers} fingers at once, because an open string cannot ring under a barre.`,
      ),
  );
