import { describe, expect, test } from "bun:test";
import type { Edit, TabBar } from "@fretsight/schema";
import { applyEdits, EditError, findUnplayable } from "../src/index.ts";
import { loadDemo } from "./support.ts";

const arrangement = "simple-picking" as const;
const bar = (index: number, change: (bar: TabBar) => void = () => undefined): TabBar => {
  const song = loadDemo();
  const copy = structuredClone(song.arrangements.find((a) => a.id === arrangement)!.bars[index]!);
  change(copy);
  return copy;
};
const replace = (startBar: number, bars: TabBar[]): Edit => ({
  type: "replaceBars",
  arrangement,
  startBar,
  bars,
});
const errorOf = (edit: Edit): string => {
  try {
    applyEdits(loadDemo(), [edit]);
  } catch (error) {
    if (error instanceof EditError) return error.code;
    throw error;
  }
  return "none";
};

describe("replaceBars", () => {
  test("swaps only the given bars, and the old bars undo it", () => {
    const song = loadDemo();
    const edited = applyEdits(song, [replace(2, [bar(2, (b) => b.beats.splice(1))])]);
    const at = (s: typeof song, i: number) =>
      s.arrangements.find((a) => a.id === arrangement)!.bars[i]!;
    expect(at(edited, 2).beats).toHaveLength(1);
    expect(at(edited, 3)).toBe(at(song, 3));
    expect(applyEdits(edited, [replace(2, [at(song, 2)])])).toEqual(song);
  });

  test.each([
    ["past the end", replace(16, [bar(16), bar(16)]), "not_found"],
    ["wrong index", replace(3, [bar(2)]), "invalid_request"],
    [
      "a wrong pitch",
      replace(2, [bar(2, (b) => (b.beats[0]!.notes[0]!.midi += 1))]),
      "invalid_request",
    ],
    [
      "overlapping beats",
      replace(2, [bar(2, (b) => (b.beats[0]!.durationTicks = 3000))]),
      "invalid_request",
    ],
    [
      "an id used in another bar",
      replace(2, [bar(2, (b) => (b.beats[0]!.id = "p-5-0"))]),
      "conflict",
    ],
    [
      "an id used twice",
      replace(2, [bar(2, (b) => (b.beats[1]!.id = b.beats[0]!.id))]),
      "conflict",
    ],
  ])("rejects %s", (_, edit, code) => expect(errorOf(edit)).toBe(code));
});

describe("findUnplayable", () => {
  test("accepts every bar of the demo song", () => {
    for (const a of loadDemo().arrangements) expect(findUnplayable(a.bars)).toEqual([]);
  });

  test("does not let a barre cross a ringing open string", () => {
    const held = bar(2);
    const template = held.beats[0]!.notes[0]!;
    const hold = (frets: number[]) => {
      held.beats[0]!.notes = frets.map((fret, i) => ({
        ...template,
        id: `n${i}`,
        string: i + 1,
        fret,
      }));
      return findUnplayable([held]);
    };
    expect(hold([1, 1, 2, 3, 3, 1])).toEqual([]);
    expect(hold([1, 2, 0, 2, 2, 1])[0]).toContain("5 fingers");
  });

  test("reports a stretch no hand can make, but ignores open strings", () => {
    const wide = bar(2);
    const notes = wide.beats[0]!.notes;
    const template = notes[0]!;
    wide.beats[0]!.notes = [
      { ...template, string: 6, fret: 2 },
      { ...template, id: "x", string: 1, fret: 9 },
    ];
    expect(findUnplayable([wide])[0]).toContain("stretch of 7 frets");
    wide.beats[0]!.notes[0]!.fret = 0;
    expect(findUnplayable([wide])).toEqual([]);
  });
});
