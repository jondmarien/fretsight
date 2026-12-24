import {
  type ArrangementId,
  MAX_FRET,
  type SongAnalysis,
  type TabBeat,
  type TabNote,
} from "@fretsight/schema";
import type { Selection } from "./selection.ts";

export interface NoteOption {
  string: number;
  fret: number;
}

/** Frets count from the capo, so a capo leaves fewer of them. */
export const highestFret = (capo: number): number => MAX_FRET - capo;

/** Every other place on the neck that gives the same pitch and is free on this beat. */
export function samePitchPositions(
  song: Pick<SongAnalysis, "tuning" | "capo">,
  beat: Pick<TabBeat, "notes">,
  note: Pick<TabNote, "id" | "midi">,
): NoteOption[] {
  const taken = new Set(beat.notes.filter((n) => n.id !== note.id).map((n) => n.string));
  return song.tuning.strings.flatMap((open, i) => {
    const string = i + 1;
    const fret = note.midi - open - song.capo;
    return fret >= 0 && fret <= highestFret(song.capo) && !taken.has(string)
      ? [{ string, fret }]
      : [];
  });
}

export const freeStrings = (beat: Pick<TabBeat, "notes">): number[] =>
  [1, 2, 3, 4, 5, 6].filter((string) => !beat.notes.some((note) => note.string === string));

export interface PlacedNote {
  bar: number;
  beat: TabBeat;
  note: TabNote;
}

/** Every note in playing order, lowest string first within a beat. */
export function notesInOrder(song: SongAnalysis, id: ArrangementId): PlacedNote[] {
  const arrangement = song.arrangements.find((a) => a.id === id);
  return (arrangement?.bars ?? []).flatMap((bar) =>
    bar.beats.flatMap((beat) =>
      beat.notes
        .toSorted((a, b) => b.string - a.string)
        .map((note) => ({ bar: bar.index, beat, note })),
    ),
  );
}

/** The bar that holds what was picked. */
export function barOf(song: SongAnalysis, id: ArrangementId, picked: Selection): number | null {
  if (picked.type === "chord") return song.chords.find((c) => c.id === picked.chordId)?.bar ?? null;
  const bar = song.arrangements
    .find((a) => a.id === id)
    ?.bars.find((b) =>
      b.beats.some((beat) =>
        picked.type === "beat"
          ? beat.id === picked.beatId
          : beat.notes.some((note) => note.id === picked.noteId),
      ),
    );
  return bar?.index ?? null;
}

export function findBeat(song: SongAnalysis, id: ArrangementId, beatId: string): TabBeat | null {
  const arrangement = song.arrangements.find((a) => a.id === id);
  for (const bar of arrangement?.bars ?? []) {
    const beat = bar.beats.find((b) => b.id === beatId);
    if (beat) return beat;
  }
  return null;
}
