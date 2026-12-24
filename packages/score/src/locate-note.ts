import type { ArrangementId, TabBeat, TabNote } from "@fretsight/schema";
import { findArrangement, layoutBar, printedChords, type ScoreSource } from "./layout.ts";

export interface BeatPosition {
  /** alphaTab's `bar.index`. */
  bar: number;
  /** alphaTab's `beat.index`, which counts rests and the later parts of tied notes. */
  beat: number;
}

export interface NotePosition extends BeatPosition {
  /** alphaTab's `note.string`: 1 is the lowest string, the reverse of ours. */
  string: number;
}

/** Our string number (1 = highest) for alphaTab's (1 = lowest), and the other way round. */
export const flipString = (string: number): number => 7 - string;

/** Null when there is nothing of ours at that place, such as a rest that only fills a gap. */
export function beatAt(
  song: ScoreSource,
  arrangementId: ArrangementId,
  { bar, beat }: BeatPosition,
): TabBeat | null {
  const meter = song.bars[bar];
  const tabBar = findArrangement(song, arrangementId).bars[bar];
  if (!meter || !tabBar) return null;
  const chords = printedChords(song).get(bar) ?? [];
  return layoutBar(meter, tabBar.beats, chords)[beat]?.source ?? null;
}

/** The note drawn at a place in the rendered score. Any part of a tied note gives that note. */
export function noteAt(
  song: ScoreSource,
  arrangementId: ArrangementId,
  position: NotePosition,
): TabNote | null {
  const string = flipString(position.string);
  const beat = beatAt(song, arrangementId, position);
  return beat?.notes.find((note) => note.string === string) ?? null;
}
