import {
  type Arrangement,
  type ArrangementId,
  type Edit,
  findSongProblems,
  type SongAnalysis,
  type TabBar,
  type TabBeat,
  type TabNote,
} from "@fretsight/schema";
import { shapeMatches } from "./chord-tones.ts";

/** A subset of the API's error codes, so the server can pass them straight through. */
export type EditErrorCode = "not_found" | "conflict" | "invalid_request";

export class EditError extends Error {
  override readonly name = "EditError";
  constructor(
    readonly code: EditErrorCode,
    message: string,
  ) {
    super(message);
  }
}

type EditOf<T extends Edit["type"]> = Extract<Edit, { type: T }>;

/** Replaces the one item that matches and keeps every other reference, so React can skip them. */
function replaceOne<T>(items: T[], matches: (item: T) => boolean, change: (item: T) => T): T[] {
  const index = items.findIndex(matches);
  return items.map((item, i) => (i === index ? change(item) : item));
}

function updateArrangement(
  song: SongAnalysis,
  id: ArrangementId,
  change: (arrangement: Arrangement) => Arrangement,
): SongAnalysis {
  if (!song.arrangements.some((a) => a.id === id))
    throw new EditError("not_found", `This song has no "${id}" arrangement.`);
  return { ...song, arrangements: replaceOne(song.arrangements, (a) => a.id === id, change) };
}

function updateBeat(
  song: SongAnalysis,
  id: ArrangementId,
  matches: (beat: TabBeat) => boolean,
  missing: string,
  change: (beat: TabBeat) => TabBeat,
): SongAnalysis {
  return updateArrangement(song, id, (arrangement) => {
    if (!arrangement.bars.some((bar) => bar.beats.some(matches)))
      throw new EditError("not_found", missing);
    return {
      ...arrangement,
      bars: replaceOne(
        arrangement.bars,
        (bar) => bar.beats.some(matches),
        (bar) => ({ ...bar, beats: replaceOne(bar.beats, matches, change) }),
      ),
    };
  });
}

const hasNote =
  (noteId: string) =>
  (beat: TabBeat): boolean =>
    beat.notes.some((note) => note.id === noteId);

function pitchAt(song: SongAnalysis, string: number, fret: number): number {
  const open = song.tuning.strings[string - 1];
  if (open === undefined) throw new EditError("not_found", `There is no string ${string}.`);
  return open + song.capo + fret;
}

function assertStringFree(beat: TabBeat, string: number, except?: string): void {
  if (beat.notes.some((note) => note.string === string && note.id !== except))
    throw new EditError("conflict", `String ${string} already has a note on this beat.`);
}

function setChord(song: SongAnalysis, edit: EditOf<"setChord">): SongAnalysis {
  if (!song.chords.some((chord) => chord.id === edit.chordId))
    throw new EditError("not_found", "This chord no longer exists.");
  return {
    ...song,
    chords: replaceOne(
      song.chords,
      (chord) => chord.id === edit.chordId,
      (chord) => {
        const shape = edit.shape ?? chord.shape;
        const keepShape =
          shape !== null &&
          ((!edit.shape && edit.symbol === chord.symbol) ||
            shapeMatches(shape, edit.symbol, song.tuning, song.capo));
        return {
          ...chord,
          symbol: edit.symbol,
          shape: keepShape ? shape : null,
          confidence: 1,
          edited: true,
        };
      },
    ),
  };
}

function setNote(song: SongAnalysis, edit: EditOf<"setNote">): SongAnalysis {
  const { arrangement, noteId, string, fret } = edit;
  const midi = pitchAt(song, string, fret);
  return updateBeat(song, arrangement, hasNote(noteId), "This note no longer exists.", (beat) => {
    assertStringFree(beat, string, noteId);
    return {
      ...beat,
      notes: replaceOne(
        beat.notes,
        (note) => note.id === noteId,
        (note) => ({ ...note, string, fret, midi, confidence: 1, edited: true }),
      ),
    };
  });
}

function addNote(song: SongAnalysis, edit: EditOf<"addNote">): SongAnalysis {
  const { arrangement, beatId, noteId, string, fret } = edit;
  const taken = song.arrangements.some((a) =>
    a.bars.some((bar) => bar.beats.some(hasNote(noteId))),
  );
  if (taken) throw new EditError("conflict", "A note with this id already exists.");
  const midi = pitchAt(song, string, fret);
  return updateBeat(
    song,
    arrangement,
    (beat) => beat.id === beatId,
    "This beat no longer exists.",
    (beat) => {
      assertStringFree(beat, string);
      const added: TabNote = {
        id: noteId,
        string,
        fret,
        midi,
        confidence: 1,
        finger: null,
        technique: null,
        // Joins the beat it is added to; otherwise one damped note would break a ringing chord.
        letRing: beat.notes.length > 0 && beat.notes.every((note) => note.letRing),
        edited: true,
      };
      return { ...beat, notes: [...beat.notes, added] };
    },
  );
}

function deleteNote(song: SongAnalysis, edit: EditOf<"deleteNote">): SongAnalysis {
  return updateBeat(
    song,
    edit.arrangement,
    hasNote(edit.noteId),
    "This note no longer exists.",
    (beat) => {
      const notes = beat.notes.filter((note) => note.id !== edit.noteId);
      return { ...beat, notes, strum: notes.length === 0 ? null : beat.strum };
    },
  );
}

const idsOf = (bars: TabBar[]): string[] =>
  bars.flatMap((bar) => bar.beats.flatMap((beat) => [beat.id, ...beat.notes.map((n) => n.id)]));

function replaceBars(song: SongAnalysis, edit: EditOf<"replaceBars">): SongAnalysis {
  const { startBar, bars } = edit;
  const endBar = startBar + bars.length;
  if (endBar > song.bars.length) throw new EditError("not_found", "These bars do not exist.");
  if (bars.some((bar, i) => bar.index !== startBar + i))
    throw new EditError("invalid_request", "The new bars are numbered wrongly.");

  const incoming = idsOf(bars);
  const kept = new Set(
    song.arrangements.flatMap((a) =>
      idsOf(
        a.id === edit.arrangement ? a.bars.filter((_, i) => i < startBar || i >= endBar) : a.bars,
      ),
    ),
  );
  if (new Set(incoming).size !== incoming.length || incoming.some((id) => kept.has(id)))
    throw new EditError("conflict", "The new bars reuse an existing id.");

  const next = updateArrangement(song, edit.arrangement, (arrangement) => ({
    ...arrangement,
    bars: arrangement.bars.toSpliced(startBar, bars.length, ...bars),
  }));
  // Every other edit is correct by construction. This one carries whole bars from outside.
  const [problem] = findSongProblems(next);
  if (problem !== undefined) throw new EditError("invalid_request", `Invalid bars: ${problem}.`);
  return next;
}

function applyEdit(song: SongAnalysis, edit: Edit): SongAnalysis {
  switch (edit.type) {
    case "setMeta":
      return { ...song, title: edit.title, artist: edit.artist };
    case "setChord":
      return setChord(song, edit);
    case "setNote":
      return setNote(song, edit);
    case "addNote":
      return addNote(song, edit);
    case "deleteNote":
      return deleteNote(song, edit);
    case "replaceBars":
      return replaceBars(song, edit);
    case "setSyncOffset":
      return { ...song, syncOffsetMs: edit.ms };
    case "renameSection":
      if (!song.sections.some((section) => section.id === edit.sectionId))
        throw new EditError("not_found", "This section no longer exists.");
      return {
        ...song,
        sections: replaceOne(
          song.sections,
          (section) => section.id === edit.sectionId,
          (section) => ({ ...section, name: edit.name }),
        ),
      };
  }
}

/**
 * Applies edits in order and returns a new song; the input is never changed. If any edit fails,
 * `EditError` is thrown and none of them count.
 */
export const applyEdits = (song: SongAnalysis, edits: Edit[]): SongAnalysis =>
  edits.reduce(applyEdit, song);
