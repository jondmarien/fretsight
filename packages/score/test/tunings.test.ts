import { describe, expect, test } from "bun:test";
import { TuningSchema } from "@fretsight/schema";
import { customTuning, noteName, TUNING_PRESETS, TuningError } from "../src/index.ts";

describe("TUNING_PRESETS", () => {
  test("are valid and have unique ids", () => {
    for (const tuning of TUNING_PRESETS) expect(TuningSchema.parse(tuning)).toEqual(tuning);
    expect(new Set(TUNING_PRESETS.map((t) => t.id)).size).toBe(TUNING_PRESETS.length);
  });

  test.each([
    ["standard", [64, 59, 55, 50, 45, 40]],
    ["drop-d", [64, 59, 55, 50, 45, 38]],
    ["dadgad", [62, 57, 55, 50, 45, 38]],
    ["open-g", [62, 59, 55, 50, 43, 38]],
    ["open-d", [62, 57, 54, 50, 45, 38]],
    ["open-e", [64, 59, 56, 52, 47, 40]],
    ["half-step-down", [63, 58, 54, 49, 44, 39]],
    ["full-step-down", [62, 57, 53, 48, 43, 38]],
    ["drop-c", [62, 57, 53, 48, 43, 36]],
    ["open-c", [64, 60, 55, 48, 43, 36]],
  ])("%s lists string 1 first", (id, strings) =>
    expect(TUNING_PRESETS.find((t) => t.id === id)?.strings).toEqual(strings),
  );
});

describe("customTuning", () => {
  test("takes the lowest string first, in any letter case", () =>
    expect(customTuning(["d2", " A2", "D3", "f#3", "Bb3", "E♭4"])).toEqual({
      id: "custom",
      name: "Custom (D2 A2 D3 F#3 Bb3 E♭4)",
      strings: [63, 58, 54, 50, 45, 38],
    }));

  test("allows strings that are not in order of pitch", () =>
    expect(customTuning(["E2", "A2", "D3", "G2", "B3", "E4"]).strings[2]).toBe(43));

  test.each([
    [["D2", "A2", "D3", "G3", "A3"], "needs 6 notes"],
    [["D2", "A2", "D3", "G3", "A3", "H4"], '"H4" is not a note'],
    [["D2", "A2", "D3", "G3", "A3", "D"], "not a note"],
    [["D2", "A2", "D3", "G3", "A3", ""], "not a note"],
    [["B0", "A2", "D3", "G3", "A3", "D4"], "out of range"],
    [["D2", "A2", "D3", "G3", "A3", "D8"], "out of range"],
  ])("rejects %p", (notes, message) => {
    expect(() => customTuning(notes)).toThrow(TuningError);
    expect(() => customTuning(notes)).toThrow(message);
  });
});

test("noteName", () => {
  expect([24, 38, 60, 61, 84].map((midi) => noteName(midi))).toEqual([
    "C1",
    "D2",
    "C4",
    "C#4",
    "C6",
  ]);
  expect(noteName(39, true)).toBe("Eb2");
});
