import { expect, test } from "bun:test";
import { shapeMatches, TUNING_PRESETS, usualVoicing, voicings } from "../src/index.ts";

const standard = TUNING_PRESETS.find(({ id }) => id === "standard")!;
/** The way players write a shape: string 6 first. */
const written = (symbol: string, capo = 0, tuning = standard) =>
  voicings(symbol, tuning, capo).map((shape) =>
    [...shape]
      .reverse()
      .map((fret) => fret ?? "x")
      .join(shape.some((f) => f! > 9) ? "-" : ""),
  );

test("knows the shapes of the chord books, and the easy ones", () => {
  for (const shape of ["x32010", "x35553", "8-10-10-9-8-8"]) expect(written("C")).toContain(shape);
  for (const shape of ["133211", "xx3211", "x-8-10-10-10-8"]) expect(written("F")).toContain(shape);
  expect(written("G")[0]).toBe("320003");
  // With a capo on fret 2 an A is held as a G.
  expect(written("A", 2)).toEqual(written("G"));
  expect(written("N.C.")).toEqual([]);
});

test.each(["C", "F#", "A#m", "Fmaj7", "F#/A#", "C#m7b5", "E5", "Dsus4", "Bdim7"])(
  "every shape of %s really is that chord, and a hand can hold it",
  (symbol) => {
    for (const tuning of TUNING_PRESETS)
      for (const shape of voicings(symbol, tuning, 0)) {
        expect(shapeMatches(shape, symbol, tuning, 0)).toBe(true);
        const pressed = shape.filter((fret): fret is number => fret !== null && fret > 0);
        if (pressed.length > 0) expect(Math.max(...pressed) - Math.min(...pressed)).toBeLessThan(4);
      }
    expect(voicings(symbol, standard, 0).length).toBeGreaterThan(1);
  },
);

test.each([
  "x32010",
  "320003",
  "xx0232",
  "x02220",
  "022100",
  "133211",
  "x24432",
  "244222",
  "x20202",
])("the usual shape is the one from the chord book: %s", (book) => {
  const names = ["C", "G", "D", "A", "E", "F", "Bm", "F#m", "Bm7"];
  const usual = names.map((name) =>
    [...(usualVoicing(name, standard, 0) ?? [])]
      .reverse()
      .map((fret) => fret ?? "x")
      .join(""),
  );
  expect(usual).toContain(book);
});
