import type { ChordEvent, Tuning } from "@fretsight/schema";
import { parseSymbol, pitchClass } from "./chords.ts";

export interface ChordTones {
  root: number;
  /** Pitch class that must sound lowest: the slash bass, or the root. */
  bass: number;
  /** Pitch classes a voicing needs to deserve the name. */
  required: Set<number>;
  /** `required` plus tones players routinely leave out, such as a perfect fifth. */
  allowed: Set<number>;
}

const TOKEN =
  /^(?:maj|min|dim|hdim|aug|sus[24]?|add(?:2|4|6|9|11|13)|no[35]|omit[35]|[b#](?:5|9|11|13)|69|13|11|[2-79]|m|M|-|\+|°|ø)/;
const EXTENSIONS: Record<string, number> = { "9": 2, "11": 5, "13": 9 };
const ADDED: Record<string, number> = { "2": 2, "4": 5, "6": 9, "9": 2, "11": 5, "13": 9 };
const ALTERED: Record<string, number> = { "9": 2, "11": 5, "13": 9 };

/** Null when the symbol has no pitches (`N.C.`) or uses a quality we do not know. */
export function chordTones(symbol: string): ChordTones | null {
  const chord = parseSymbol(symbol);
  if (!chord) return null;

  let third: number | null = 4;
  let fifth: number | null = 7;
  let seventh: number | null = null;
  let majorSeventh = false;
  let diminished = false;
  const named = new Set<number>();
  const optional = new Set<number>();

  let rest = chord.quality.replace(/[(),]/g, "");
  while (rest !== "") {
    const token = TOKEN.exec(rest)?.[0];
    if (token === undefined) return null;
    rest = rest.slice(token.length);

    if (token === "maj" || token === "M") majorSeventh = true;
    else if (token === "min" || token === "m" || token === "-") third = 3;
    else if (token === "dim" || token === "°") {
      third = 3;
      fifth = 6;
      diminished = true;
    } else if (token === "hdim" || token === "ø") {
      third = 3;
      fifth = 6;
      seventh = 10;
    } else if (token === "aug" || token === "+") fifth = 8;
    else if (token.startsWith("sus")) {
      third = null;
      named.add(token === "sus2" ? 2 : 5);
    } else if (token.startsWith("add")) named.add(ADDED[token.slice(3)] ?? 0);
    else if (token === "no3" || token === "omit3") third = null;
    else if (token === "no5" || token === "omit5") fifth = null;
    else if (token === "b5" || token === "#5") fifth = token === "b5" ? 6 : 8;
    else if (token.startsWith("b") || token.startsWith("#"))
      named.add((ALTERED[token.slice(1)] ?? 0) + (token.startsWith("b") ? -1 : 1));
    else if (token === "5") third = null;
    else if (token === "69") named.add(9).add(2);
    else if (token === "2" || token === "4" || token === "6") named.add(ADDED[token] ?? 0);
    else {
      seventh ??= diminished ? 9 : majorSeventh ? 11 : 10;
      if (token !== "7") named.add(EXTENSIONS[token] ?? 0);
      if (token === "11" || token === "13") optional.add(2);
      if (token === "13") optional.add(5);
    }
  }

  const root = pitchClass(chord.root);
  const absolute = (interval: number): number => (root + interval) % 12;
  const required = new Set([0, ...named].map(absolute));
  if (third !== null) required.add(absolute(third));
  if (seventh !== null) required.add(absolute(seventh));
  const allowed = new Set([...required, ...[...optional].map(absolute)]);
  if (fifth !== null) {
    allowed.add(absolute(fifth));
    // A power chord is nothing but its fifth, and an altered fifth is what names the chord.
    if (fifth !== 7 || required.size === 1) required.add(absolute(fifth));
  }
  const bass = chord.bass === null ? root : pitchClass(chord.bass);
  allowed.add(bass);
  return { root, bass, required, allowed };
}

/** Whether a fingering still sounds like the chord name it is shown under. */
export function shapeMatches(
  shape: NonNullable<ChordEvent["shape"]>,
  symbol: string,
  tuning: Tuning,
  capo: number,
): boolean {
  const tones = chordTones(symbol);
  if (!tones) return false;
  const pitches = shape.flatMap((fret, i) => {
    const open = tuning.strings[i];
    return fret === null || open === undefined ? [] : [open + capo + fret];
  });
  if (pitches.length === 0) return false;
  const classes = new Set(pitches.map((pitch) => pitch % 12));
  return (
    Math.min(...pitches) % 12 === tones.bass &&
    [...classes].every((pitch) => tones.allowed.has(pitch)) &&
    [...tones.required].every((pitch) => classes.has(pitch))
  );
}
