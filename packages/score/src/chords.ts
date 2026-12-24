export const NO_CHORD = "N.C.";

export interface ParsedChord {
  root: string;
  /** Everything between the root and the slash, e.g. `m7b5`. Empty for a plain major chord. */
  quality: string;
  bass: string | null;
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const LETTER_PITCH = [0, 2, 4, 5, 7, 9, 11] as const;
/** Letter steps from the root for each interval a bass note can make with it. */
const BASS_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6] as const;

const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
/** The spellings players expect to read, which differ between major and minor roots. */
const COMMON_MAJOR = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const COMMON_MINOR = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"] as const;

const mod12 = (n: number): number => ((n % 12) + 12) % 12;

/** Pitch class 0 to 11 of a name such as `F#`, with C as 0. */
export function pitchClass(name: string): number {
  const letter = LETTERS.indexOf(name.charAt(0) as (typeof LETTERS)[number]);
  const accidental = name.endsWith("#") ? 1 : name.length > 1 ? -1 : 0;
  return mod12((LETTER_PITCH[letter] ?? 0) + accidental);
}

/** Null for `N.C.` and for anything that is not a chord symbol. */
export function parseSymbol(symbol: string): ParsedChord | null {
  const match = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(symbol);
  if (!match?.[1]) return null;
  return { root: match[1], quality: match[2] ?? "", bass: match[3] ?? null };
}

const isMinor = (quality: string): boolean => /^(m(?!aj)|-|dim|°|ø|hdim)/.test(quality);

/** Spells the bass from the chord it belongs to, so D over its third is `D/F#`, never `D/Gb`. */
function spellBass(root: string, pitch: number): string {
  const steps = BASS_STEPS[mod12(pitch - pitchClass(root))] ?? 0;
  const letter = (LETTERS.indexOf(root.charAt(0) as (typeof LETTERS)[number]) + steps) % 7;
  const accidental = mod12(pitch - (LETTER_PITCH[letter] ?? 0) + 6) - 6;
  const spelled = `${LETTERS[letter]}${accidental === 1 ? "#" : accidental === -1 ? "b" : ""}`;
  const awkward = Math.abs(accidental) > 1 || ["E#", "B#", "Cb", "Fb"].includes(spelled);
  if (!awkward) return spelled;
  return (root.endsWith("b") ? FLAT : SHARP)[pitch] ?? spelled;
}

/**
 * Moves a symbol by semitones. Without `preferFlats` each chord gets its usual spelling
 * (`Eb`, `Bb`, but `F#m`, `C#m`).
 */
export function transposeSymbol(symbol: string, semitones: number, preferFlats?: boolean): string {
  const chord = parseSymbol(symbol);
  if (!chord || (mod12(semitones) === 0 && preferFlats === undefined)) return symbol;

  const names =
    preferFlats === undefined
      ? isMinor(chord.quality)
        ? COMMON_MINOR
        : COMMON_MAJOR
      : preferFlats
        ? FLAT
        : SHARP;
  const root = names[mod12(pitchClass(chord.root) + semitones)] ?? chord.root;
  if (chord.bass === null) return root + chord.quality;

  const bassPitch = mod12(pitchClass(chord.bass) + semitones);
  const bass = preferFlats === undefined ? spellBass(root, bassPitch) : names[bassPitch];
  return `${root}${chord.quality}/${bass}`;
}

/** The shape name a player fingers for a sounding chord: a sounding `A` with capo 2 is a `G`. */
export const playedSymbol = (symbol: string, capo: number): string =>
  transposeSymbol(symbol, -capo);
