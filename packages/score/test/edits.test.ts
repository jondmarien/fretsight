import { describe, expect, test } from "bun:test";
import { type Edit, findSongProblems, type SongAnalysis } from "@fretsight/schema";
import { applyEdits, EditError } from "../src/index.ts";
import { loadDemo } from "./support.ts";

const beat = (song: SongAnalysis, index = 0) => song.arrangements[0]!.bars[1]!.beats[index]!;
const codeOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error.code;
    throw error;
  }
  return "none";
};
const arrangement = "original" as const;

describe("applyEdits", () => {
  test("changes title, artist, offset and section name", () => {
    const song = applyEdits(loadDemo(), [
      { type: "setMeta", title: "New", artist: null },
      { type: "setSyncOffset", ms: -40 },
      { type: "renameSection", sectionId: "sec-1", name: "Verse 1" },
    ]);
    expect([song.title, song.artist, song.syncOffsetMs, song.sections[1]!.name]).toEqual([
      "New",
      null,
      -40,
      "Verse 1",
    ]);
  });

  test("setNote moves the pitch with the position", () => {
    const song = applyEdits(loadDemo(), [
      { type: "setNote", arrangement, noteId: "o-1-0-0", string: 5, fret: 7 },
    ]);
    expect(beat(song).notes[0]).toMatchObject({
      string: 5,
      fret: 7,
      midi: 45 + 2 + 7,
      edited: true,
      confidence: 1,
      finger: "p",
    });
    expect(findSongProblems(song)).toEqual([]);
  });

  test("addNote joins the beat and is marked as edited", () => {
    const song = applyEdits(loadDemo(), [
      { type: "addNote", arrangement, beatId: "o-1-0", noteId: "new", string: 2, fret: 1 },
    ]);
    expect(beat(song).notes.at(-1)).toEqual({
      id: "new",
      string: 2,
      fret: 1,
      midi: 59 + 2 + 1,
      confidence: 1,
      finger: null,
      technique: null,
      letRing: true,
      edited: true,
    });
    expect(findSongProblems(song)).toEqual([]);
  });

  test("deleting the last note leaves a rest without a strum", () => {
    const before = loadDemo();
    beat(before, 1).strum = "down";
    const song = applyEdits(before, [{ type: "deleteNote", arrangement, noteId: "o-1-2-0" }]);
    expect(beat(song, 1)).toMatchObject({ id: "o-1-2", notes: [], strum: null });
  });

  test("setChord keeps a shape that still fits and clears one that does not", () => {
    const [same, slash, other] = ["A", "A/E", "Am"].map(
      (symbol) => applyEdits(loadDemo(), [{ type: "setChord", chordId: "c-1", symbol }]).chords[0]!,
    );
    expect(same).toMatchObject({ symbol: "A", shape: [3, 0, 0, 0, 2, 3], edited: true });
    expect(slash).toMatchObject({ symbol: "A/E", shape: null, edited: true });
    expect(other).toMatchObject({ symbol: "Am", shape: null, edited: true, confidence: 1 });
  });

  test("setChord takes the diagram it is given, unless that is another chord", () => {
    const am = applyEdits(loadDemo(), [{ type: "setChord", chordId: "c-1", symbol: "Am" }]);
    const change = (symbol: string) =>
      applyEdits(am, [{ type: "setChord", chordId: "c-1", symbol, shape: [3, 0, 0, 0, 2, 3] }])
        .chords[0]!.shape;
    expect(change("A")).toEqual([3, 0, 0, 0, 2, 3]);
    expect(change("Am")).toBeNull();
  });

  test("never changes its input, and shares what it did not touch", () => {
    const before = loadDemo();
    const after = applyEdits(before, [
      { type: "setNote", arrangement, noteId: "o-1-0-0", string: 6, fret: 5 },
      { type: "setChord", chordId: "c-1", symbol: "Am" },
    ]);
    expect(before).toEqual(loadDemo());
    expect(after.arrangements[1]).toBe(before.arrangements[1]);
    expect(after.arrangements[0]!.bars[2]).toBe(before.arrangements[0]!.bars[2]);
  });

  test("applies in order, so later edits see earlier ones", () => {
    const song = applyEdits(loadDemo(), [
      { type: "deleteNote", arrangement, noteId: "o-1-0-0" },
      { type: "addNote", arrangement, beatId: "o-1-0", noteId: "new", string: 6, fret: 0 },
      { type: "setNote", arrangement, noteId: "new", string: 6, fret: 2 },
    ]);
    expect(beat(song).notes.map((n) => [n.string, n.fret])).toEqual([
      [1, 3],
      [6, 2],
    ]);
  });

  const failures: [string, Edit, string][] = [
    ["unknown chord", { type: "setChord", chordId: "x", symbol: "C" }, "not_found"],
    ["unknown section", { type: "renameSection", sectionId: "x", name: "A" }, "not_found"],
    ["unknown note", { type: "deleteNote", arrangement, noteId: "x" }, "not_found"],
    [
      "note of another arrangement",
      { type: "deleteNote", arrangement: "simple-picking", noteId: "o-1-0-0" },
      "not_found",
    ],
    [
      "unknown beat",
      { type: "addNote", arrangement, beatId: "x", noteId: "n", string: 1, fret: 0 },
      "not_found",
    ],
    [
      "string in use",
      { type: "addNote", arrangement, beatId: "o-1-0", noteId: "n", string: 1, fret: 0 },
      "conflict",
    ],
    [
      "move onto a string in use",
      { type: "setNote", arrangement, noteId: "o-1-0-0", string: 1, fret: 0 },
      "conflict",
    ],
    [
      "note id in use in any arrangement",
      { type: "addNote", arrangement, beatId: "o-1-0", noteId: "p-1-0-0", string: 2, fret: 0 },
      "conflict",
    ],
  ];
  test.each(failures)("refuses %s", (_name, edit, code) =>
    expect(codeOf(() => applyEdits(loadDemo(), [edit]))).toBe(code),
  );
});
