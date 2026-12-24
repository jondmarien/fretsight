import { describe, expect, test } from "bun:test";
import demo from "../../../fixtures/demo-song.json";
import {
  ChordSymbolSchema,
  findSongProblems,
  type SongAnalysis,
  SongAnalysisSchema,
} from "../src/index.ts";

const load = (): SongAnalysis => SongAnalysisSchema.parse(structuredClone(demo));

describe("SongAnalysisSchema", () => {
  test("accepts the demo song", () => expect(findSongProblems(load())).toEqual([]));

  test("rejects a pitch that disagrees with its string and fret", () => {
    const song = load();
    song.arrangements[0]!.bars[1]!.beats[0]!.notes[0]!.midi += 1;
    expect(findSongProblems(song)[0]).toContain("pitch does not match");
  });

  test("rejects sync points that go back in time", () => {
    const song = load();
    song.syncPoints[2]!.ms = 0;
    expect(findSongProblems(song)[0]).toContain("does not move forward in time");
  });

  test("rejects unknown fields", () =>
    expect(SongAnalysisSchema.safeParse({ ...load(), ownerId: "x" }).success).toBe(false));
});

test.each([
  ["Bm7", true],
  ["D/F#", true],
  ["N.C.", true],
  ["C#m7b5", true],
  ["Asus4", true],
  ["H", false],
  ["A<b>", false],
  ['A"', false],
])("chord symbol %s -> %p", (symbol, ok) =>
  expect(ChordSymbolSchema.safeParse(symbol).success).toBe(ok),
);
