import { type Tuning, TuningSchema } from "@fretsight/schema";

export class TuningError extends Error {
  override readonly name = "TuningError";
}

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
const LETTER_PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const STRING_COUNT = 6;
const LOWEST_PITCH = 24;
const HIGHEST_PITCH = 84;

/** Scientific pitch name, e.g. `noteName(38)` is `D2`. Middle C (60) is `C4`. */
export function noteName(midi: number, preferFlats = false): string {
  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function parseNote(text: string): number {
  const match = /^([A-G])([#♯b♭]?)(-?\d)$/.exec(
    text.trim().replace(/^[a-g]/, (letter) => letter.toUpperCase()),
  );
  const letter = LETTER_PITCH[match?.[1] ?? ""];
  if (!match || letter === undefined)
    throw new TuningError(`"${text}" is not a note. Write it like D2 or F#3.`);
  const accidental = match[2] === "" ? 0 : match[2] === "#" || match[2] === "♯" ? 1 : -1;
  return (Number(match[3]) + 1) * 12 + letter + accidental;
}

/** Notes are written the way players say them: lowest string (6) first. */
const preset = (id: string, name: string, notes: string): Tuning => ({
  id,
  name,
  strings: notes.split(" ").map(parseNote).reverse(),
});

export const TUNING_PRESETS: Tuning[] = [
  preset("standard", "Standard", "E2 A2 D3 G3 B3 E4"),
  preset("drop-d", "Drop D", "D2 A2 D3 G3 B3 E4"),
  preset("dadgad", "DADGAD", "D2 A2 D3 G3 A3 D4"),
  preset("open-g", "Open G", "D2 G2 D3 G3 B3 D4"),
  preset("open-d", "Open D", "D2 A2 D3 F#3 A3 D4"),
  preset("open-e", "Open E", "E2 B2 E3 G#3 B3 E4"),
  preset("half-step-down", "Half step down", "Eb2 Ab2 Db3 Gb3 Bb3 Eb4"),
  preset("full-step-down", "Full step down", "D2 G2 C3 F3 A3 D4"),
  preset("drop-c", "Drop C", "C2 G2 C3 F3 A3 D4"),
  preset("open-c", "Open C", "C2 G2 C3 G3 C4 E4"),
];

/**
 * Builds a tuning from names such as `["D2", "A2", "D3", "G3", "A3", "D4"]`, string 6 (lowest)
 * first, as players write them.
 */
export function customTuning(notes: string[]): Tuning {
  if (notes.length !== STRING_COUNT)
    throw new TuningError(`A tuning needs ${STRING_COUNT} notes, got ${notes.length}.`);
  const pitches = notes.map((note) => {
    const pitch = parseNote(note);
    if (pitch < LOWEST_PITCH || pitch > HIGHEST_PITCH)
      throw new TuningError(
        `${note.trim()} is out of range. Use ${noteName(LOWEST_PITCH)} to ${noteName(HIGHEST_PITCH)}.`,
      );
    return pitch;
  });
  return TuningSchema.parse({
    id: "custom",
    name: `Custom (${notes.map((n) => n.trim().replace(/^[a-g]/, (c) => c.toUpperCase())).join(" ")})`,
    strings: pitches.reverse(),
  });
}
