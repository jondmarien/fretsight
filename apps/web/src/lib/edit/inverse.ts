import type { ArrangementId, Edit, SongAnalysis, TabNote } from "@fretsight/schema";

/** The edit that puts back what `edit` is about to change. Null when there is nothing to restore. */
export function inverseEdit(song: SongAnalysis, edit: Edit): Edit | null {
  switch (edit.type) {
    case "setMeta":
      return { type: "setMeta", title: song.title, artist: song.artist };
    case "setSyncOffset":
      return { type: "setSyncOffset", ms: song.syncOffsetMs };
    case "setChord": {
      const chord = song.chords.find((c) => c.id === edit.chordId);
      return chord ? { type: "setChord", chordId: chord.id, symbol: chord.symbol } : null;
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
    case "deleteNote": {
      const found = findNote(song, edit.arrangement, edit.noteId);
      if (!found) return null;
      const { id, string, fret } = found.note;
      return {
        type: "addNote",
        arrangement: edit.arrangement,
        beatId: found.beatId,
        noteId: id,
        string,
        fret,
      };
    }
  }
}

export function findNote(
  song: SongAnalysis,
  arrangementId: ArrangementId,
  noteId: string,
): { note: TabNote; beatId: string } | null {
  const arrangement = song.arrangements.find((a) => a.id === arrangementId);
  for (const bar of arrangement?.bars ?? []) {
    for (const beat of bar.beats) {
      const note = beat.notes.find((n) => n.id === noteId);
      if (note) return { note, beatId: beat.id };
    }
  }
  return null;
}
