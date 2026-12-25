import { TUNING_PRESETS } from "@fretsight/score";
import { expect, test } from "bun:test";
import { shapeFor, spokenShape } from "../src/lib/chords.ts";
import { otherShapes, shapeToHold } from "../src/lib/own-shapes.ts";
import { demoSong } from "./demo-song.ts";

const standard = TUNING_PRESETS.find(({ id }) => id === "standard")!;
const dropD = TUNING_PRESETS.find(({ id }) => id === "drop-d")!;
const song = { ...demoSong(), tuning: standard, capo: 0 };
const g = { ...song.chords[0]!, symbol: "G", shape: [3, 0, 0, 0, 2, 3] };
const withG = { ...song, chords: [g] };
/** `xx540x`: a G that leaves out the lowest string. */
const mine = [null, 0, 4, 5, null, null];

test("an own shape is used as long as it is right", () => {
  expect(shapeToHold(withG, {}, g)).toEqual({ shape: g.shape, own: false });
  expect(shapeToHold(withG, { G: mine }, g)).toEqual({ shape: mine, own: true });
  expect(shapeToHold({ ...withG, capo: 2 }, { G: mine }, g).own).toBe(false);
});

test("the shape of the song never counts as an own one, nor as another one", () => {
  expect(shapeToHold(withG, { G: [...g.shape] }, g).own).toBe(false);
  expect(otherShapes(withG, {}, g).map(spokenShape)).not.toContain("320003");
});

test("a chosen shape stays in the list after a new tuning, once", () => {
  const retuned = { ...withG, tuning: dropD, chords: [{ ...g, shape: null }] };
  const chord = retuned.chords[0]!;
  const listed = otherShapes(retuned, { G: mine }, chord).map(spokenShape);
  expect(shapeToHold(retuned, { G: mine }, chord).own).toBe(true);
  expect(listed.filter((shape) => shape === spokenShape(mine))).toHaveLength(1);
  expect(listed).not.toContain(spokenShape(shapeFor(retuned, chord)!));
});
