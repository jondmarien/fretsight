import { describe, expect, test } from "bun:test";
import { ChordSymbolSchema } from "@fretsight/schema";
import {
  chordTones,
  parseSymbol,
  pitchClass,
  playedSymbol,
  shapeMatches,
  transposeSymbol,
  TUNING_PRESETS,
} from "../src/index.ts";

const standard = TUNING_PRESETS[0]!;

test.each([
  ["Bm7", { root: "B", quality: "m7", bass: null }],
  ["Bbmaj7/D", { root: "Bb", quality: "maj7", bass: "D" }],
  ["C#m7b5", { root: "C#", quality: "m7b5", bass: null }],
  ["N.C.", null],
  ["", null],
  ["H", null],
])("parseSymbol(%p)", (symbol, expected) => expect(parseSymbol(symbol)).toEqual(expected));

describe("transposeSymbol", () => {
  test.each([
    ["C", 1, "Db"],
    ["Am", 1, "Bbm"],
    ["Bm", 2, "C#m"],
    ["Bmaj7", 2, "Dbmaj7"],
    ["C/E", 2, "D/F#"],
    ["C/E", 3, "Eb/G"],
    ["D/F#", -2, "C/E"],
    ["Am/G", 2, "Bm/A"],
    ["C7/Bb", 7, "G7/F"],
    ["C/E", 1, "Db/F"],
    ["N.C.", 5, "N.C."],
    ["F#m", 0, "F#m"],
    ["Gb", 12, "Gb"],
  ])("%s by %p is %s", (symbol, semitones, expected) =>
    expect(transposeSymbol(symbol, semitones)).toBe(expected),
  );

  test("follows an explicit preference, also without moving", () => {
    expect(transposeSymbol("C#m/G#", 0, true)).toBe("Dbm/Ab");
    expect(transposeSymbol("Eb/Bb", 0, false)).toBe("D#/A#");
  });

  test("keeps every interval, stays a valid symbol and comes back", () => {
    const names = ["C", "C#", "Db", "D", "Eb", "E", "F", "F#", "Gb", "G", "Ab", "A", "Bb", "B"];
    for (const root of names)
      for (const bass of names)
        for (const quality of ["", "m7"])
          for (let by = -12; by <= 12; by++) {
            const symbol = `${root}${quality}/${bass}`;
            const moved = transposeSymbol(symbol, by);
            expect(ChordSymbolSchema.safeParse(moved).success).toBe(true);
            const chord = parseSymbol(moved)!;
            expect(pitchClass(chord.root)).toBe((pitchClass(root) + by + 12) % 12);
            expect(pitchClass(chord.bass!)).toBe((pitchClass(bass) + by + 12) % 12);
          }
  });
});

test("playedSymbol names the shape under the capo", () => {
  expect(playedSymbol("A", 2)).toBe("G");
  expect(playedSymbol("F#m7/C#", 2)).toBe("Em7/B");
  expect(playedSymbol("Bb", 0)).toBe("Bb");
});

describe("chordTones", () => {
  const required = (symbol: string): number[] | undefined => {
    const tones = chordTones(symbol);
    return tones ? [...tones.required].sort((a, b) => a - b) : undefined;
  };
  test.each([
    ["C", [0, 4]],
    ["Cm7", [0, 3, 10]],
    ["C-7", [0, 3, 10]],
    ["Cmmaj7", [0, 3, 11]],
    ["CmM7", [0, 3, 11]],
    ["Cdim7", [0, 3, 6, 9]],
    ["C°", [0, 3, 6]],
    ["Cø", [0, 3, 6, 10]],
    ["Cm7b5", [0, 3, 6, 10]],
    ["C+", [0, 4, 8]],
    ["C5", [0, 7]],
    ["C7sus4", [0, 5, 10]],
    ["Cadd9", [0, 2, 4]],
    ["C69", [0, 2, 4, 9]],
    ["C13", [0, 4, 9, 10]],
    ["C7(b9,#11)", [0, 1, 4, 6, 10]],
  ])("%s needs %p", (symbol, expected) => expect(required(symbol)).toEqual(expected));

  test("is null without pitches or for an unknown quality", () => {
    expect(chordTones("N.C.")).toBeNull();
    expect(chordTones("Cfoo")).toBeNull();
  });
});

describe("shapeMatches", () => {
  const openC = [0, 1, 0, 2, 3, null];
  test.each([
    [openC, "C", 0, true],
    [openC, "D", 2, true],
    [openC, "C7", 0, false],
    [openC, "Am7", 0, false],
    [openC, "C/E", 0, false],
    [[0, 1, 0, 2, 3, 0], "C/E", 0, true],
    [[3, 3, 5, 5, 3, null], "C5", 0, false],
    [openC, "N.C.", 0, false],
    [[null, null, null, null, null, null], "C", 0, false],
  ])("%p as %s with capo %p is %p", (shape, symbol, capo, expected) =>
    expect(shapeMatches(shape, symbol, standard, capo)).toBe(expected),
  );
});
