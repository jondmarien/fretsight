import type { ArrangementId, Edit, SongAnalysis, TabBar, TabNote } from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";

/** Undoes a list of edits, last one first. Throws `EditError` when they do not fit the song. */
export function inverseOf(song: SongAnalysis, edits: readonly Edit[]): Edit[] {
  const undo: Edit[] = [];
  let current = song;
  for (const edit of edits) {
    const inverse = inverseEdit(current, edit);
    if (inverse) undo.unshift(inverse);
    current = applyEdits(current, [edit]);
  }
  return undo;
}

/** The edit that puts back what `edit` is about to change. Null when there is nothing to restore. */
export function inverseEdit(song: SongAnalysis, edit: Edit): Edit | null {
  switch (edit.type) {
    case "setMeta":
      return { type: "setMeta", title: song.title, artist: song.artist };
    case "setSyncOffset":
      return { type: "setSyncOffset", ms: song.syncOffsetMs };
    case "setChord": {
      const chord = song.chords.find((c) => c.id === edit.chordId);
      if (!chord) return null;
      const { id, symbol, shape } = chord;
      return { type: "setChord", chordId: id, symbol, shape };
    }
    case "renameSection": {
      const section = song.sections.find((s) => s.id === edit.sectionId);
      return section ? { type: "renameSection", sectionId: section.id, name: section.name } : null;
    }
    case "addNote":
      return { type: "deleteNote", arrangement: edit.arrangement, noteId: edit.noteId };
    case "setNote": {
      const found = findNote(song, edit.arrangement, edit.noteId);
      if (!found) return null;
      const { string, fret } = found.note;
      return { ...edit, string, fret };
    }
    // Adding the note again would lose its technique, finger and strum.
    case "deleteNote": {
      const bar = findNote(song, edit.arrangement, edit.noteId)?.bar;
      return bar
        ? {
            type: "replaceBars",
            arrangement: edit.arrangement,
            startBar: bar.index,
            bars: [bar],
          }
        : null;
    }
    case "replaceBars": {
      const { startBar } = edit;
      const bars = song.arrangements
        .find((a) => a.id === edit.arrangement)
        ?.bars.slice(startBar, startBar + edit.bars.length);
      return bars?.length ? { ...edit, bars } : null;
    }
  }
}

function findNote(
  song: SongAnalysis,
  arrangementId: ArrangementId,
  noteId: string,
): { note: TabNote; bar: TabBar } | null {
  const arrangement = song.arrangements.find((a) => a.id === arrangementId);
  for (const bar of arrangement?.bars ?? []) {
    for (const beat of bar.beats) {
      const note = beat.notes.find((n) => n.id === noteId);
      if (note) return { note, bar };
    }
  }
  return null;
}
