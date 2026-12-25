import type { Edit, SongAnalysis } from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";
import { describe, expect, test } from "bun:test";
import { inverseEdit, inverseOf } from "../src/lib/edit/inverse.ts";
import {
  barOf,
  findBeat,
  freeStrings,
  notesInOrder,
  samePitchPositions,
} from "../src/lib/edit/positions.ts";
import { demoSong } from "./demo-song.ts";

const song = demoSong();
const ids = song.arrangements.map(({ id }) => id);

describe("finding notes", () => {
  test("every note is listed once, bar after bar, lowest string first", () => {
    for (const id of ids) {
      const placed = notesInOrder(song, id);
      const all = song.arrangements
        .find((a) => a.id === id)!
        .bars.flatMap((bar) => bar.beats.flatMap((beat) => beat.notes));
      expect(placed.map(({ note }) => note.id).toSorted()).toEqual(all.map((n) => n.id).toSorted());
      for (const [i, { bar, beat, note }] of placed.entries()) {
        const next = placed[i + 1];
        if (!next) continue;
        expect(next.bar).toBeGreaterThanOrEqual(bar);
        if (next.beat.id === beat.id) expect(next.note.string).toBeLessThan(note.string);
      }
    }
  });

  test("a note, a beat and a chord each know their bar", () => {
    const { bar, beat, note } = notesInOrder(song, "original").at(-1)!;
    const chord = song.chords.at(-1)!;
    expect(barOf(song, "original", { type: "note", noteId: note.id })).toBe(bar);
    expect(barOf(song, "original", { type: "beat", beatId: beat.id })).toBe(bar);
    expect(barOf(song, "original", { type: "chord", chordId: chord.id })).toBe(chord.bar);
    expect(findBeat(song, "original", beat.id)).toBe(beat);
  });

  test("what is gone is not found", () => {
    expect(barOf(song, "original", { type: "note", noteId: "gone" })).toBeNull();
    expect(barOf(song, "original", { type: "chord", chordId: "gone" })).toBeNull();
    expect(findBeat(song, "original", "gone")).toBeNull();
  });
});

test("the same note is offered on every free string, and always sounds the same", () => {
  for (const { beat, note } of notesInOrder(song, "original")) {
    const places = samePitchPositions(song, beat, note);
    expect(places).toContainEqual({ string: note.string, fret: note.fret });
    for (const { string, fret } of places) {
      expect(song.tuning.strings[string - 1]! + song.capo + fret).toBe(note.midi);
      if (string !== note.string) expect(freeStrings(beat)).toContain(string);
    }
  }
});

describe("undo", () => {
  const { beat, note } = notesInOrder(song, "original").find(
    (n) => freeStrings(n.beat).length > 0,
  )!;
  const [free] = freeStrings(beat);
  const arrangement = "original" as const;
  const bars = song.arrangements.find((a) => a.id === arrangement)!.bars;
  const edits: Record<string, Edit> = {
    names: { type: "setMeta", title: "Another", artist: "Somebody" },
    sync: { type: "setSyncOffset", ms: 120 },
    section: { type: "renameSection", sectionId: song.sections[0]!.id, name: "Opening" },
    "a moved note": {
      type: "setNote",
      arrangement,
      noteId: note.id,
      string: note.string,
      fret: note.fret + 1,
    },
    "a new note": {
      type: "addNote",
      arrangement,
      beatId: beat.id,
      noteId: "new-note",
      string: free!,
      fret: 2,
    },
    "a deleted note": { type: "deleteNote", arrangement, noteId: note.id },
    "whole bars": {
      type: "replaceBars",
      arrangement,
      startBar: 1,
      bars: [{ ...bars[1]!, beats: [] }],
    },
  };
  /** Moving a note back still counts as an edit by a person, which makes it certain. */
  const music = (value: SongAnalysis): unknown =>
    JSON.parse(JSON.stringify(value), (key, part: unknown) =>
      ["edited", "confidence"].includes(key) ? null : part,
    );

  test.each(Object.entries(edits))("brings back %s", (_, edit) => {
    const changed = applyEdits(song, [edit]);
    expect(music(changed)).not.toEqual(music(song));
    expect(music(applyEdits(changed, inverseOf(song, [edit])))).toEqual(music(song));
  });

  test("takes back several edits of one note in the right order", () => {
    const list = [edits["a moved note"]!, edits["a deleted note"]!, edits["a new note"]!];
    const changed = applyEdits(song, list);
    expect(music(applyEdits(changed, inverseOf(song, list)))).toEqual(music(song));
  });

  test("has nothing to say about things that are not there", () => {
    const gone: Edit[] = [
      { type: "setChord", chordId: "gone", symbol: "G" },
      { type: "renameSection", sectionId: "gone", name: "x" },
      { type: "setNote", arrangement, noteId: "gone", string: 1, fret: 0 },
      { type: "deleteNote", arrangement, noteId: "gone" },
    ];
    for (const edit of gone) expect(inverseEdit(song, edit)).toBeNull();
  });
});
