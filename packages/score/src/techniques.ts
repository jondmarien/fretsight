import type { Arrangement, TabNote } from "@fretsight/schema";

/** alphaTab stops looking for the other end of a slur after a few bars, and so do ears. */
const MAX_BARS_APART = 1;

/**
 * alphaTex properties for each note that carries one.
 *
 * Our `technique` says how a note itself is played: a hammer-on is on the note that is hammered.
 * alphaTex marks hammer-ons, pull-offs and slides on the note they start from, so those move to the
 * previous note on the same string. `end` holds properties for the last symbol of a tied note.
 */
export interface TechniqueMarks {
  start: Map<TabNote, string>;
  end: Map<TabNote, string>;
}

export function techniqueMarks(arrangement: Arrangement): TechniqueMarks {
  const marks: TechniqueMarks = { start: new Map(), end: new Map() };
  const lastOnString = new Map<number, { note: TabNote; bar: number }>();

  for (const bar of arrangement.bars) {
    for (const beat of bar.beats) {
      for (const note of beat.notes) {
        const last = lastOnString.get(note.string);
        const origin = last && bar.index - last.bar <= MAX_BARS_APART ? last.note : undefined;
        markNote(marks, note, origin);
        lastOnString.set(note.string, { note, bar: bar.index });
      }
    }
  }
  return marks;
}

function markNote(marks: TechniqueMarks, note: TabNote, origin: TabNote | undefined): void {
  switch (note.technique) {
    case "hammer":
      if (origin && origin.fret < note.fret) marks.end.set(origin, "h");
      break;
    case "pull":
      if (origin && origin.fret > note.fret) marks.end.set(origin, "h");
      break;
    case "slide":
      if (origin && origin.fret !== note.fret) marks.end.set(origin, "sl");
      else marks.start.set(note, "sib");
      break;
    case "bend":
      // The analysis does not measure how far a string is bent; a whole step is the usual reading.
      marks.start.set(note, "b (0 4)");
      break;
    case "mute":
      marks.start.set(note, "pm");
      break;
    case "harmonic":
      marks.start.set(note, "nh");
      break;
    case null:
      break;
  }
}
