import type { ChordEvent, SongAnalysis } from "@fretsight/schema";
import {
  NO_CHORD,
  parseSymbol,
  playedSymbol,
  shapeMatches,
  transposeSymbol,
  usualVoicing,
} from "@fretsight/score";

type ChordSong = Pick<SongAnalysis, "chords" | "capo" | "tuning">;

const NOTE_WORDS: Record<string, string> = { "#": " sharp", b: " flat" };
const spokenNote = (note: string): string => note.charAt(0) + (NOTE_WORDS[note.charAt(1)] ?? "");

/** For screen readers, which otherwise read `F#m/C#` as punctuation. */
export function spokenChord(symbol: string): string {
  if (symbol === NO_CHORD) return "No chord";
  const chord = parseSymbol(symbol);
  if (!chord) return symbol;
  const quality = chord.quality
    .replace(/^maj/, " major ")
    .replace(/^m(?!aj)/, " minor ")
    .replace(/^dim|^°/, " diminished ")
    .replace(/^aug|^\+/, " augmented ")
    .replace("sus", " suspended ");
  const bass = chord.bass ? ` over ${spokenNote(chord.bass)}` : "";
  return `${spokenNote(chord.root)}${quality}${bass}`.replace(/\s+/g, " ").trim();
}

/**
 * How wide `ChordName` sets a symbol, in em, so that a long one can be made to fit. Rounded up from the
 * widths in the typeface, because a name that is wider than this runs into what stands beside it.
 */
export function symbolWidth(symbol: string): number {
  const chord = parseSymbol(symbol);
  if (!chord) return symbol.length * 0.5;
  const small = chord.quality + (chord.bass ? `/${chord.bass}` : "");
  const widthOf = (letter: string): number => (/m/i.test(letter) ? 0.75 : 0.46);
  return [...small].reduce((sum, letter) => sum + widthOf(letter), 0.48 + chord.root.length * 0.45);
}

/** With a capo, people read and think in the shapes they hold. The song stores what sounds. */
export const shownSymbol = (song: Pick<SongAnalysis, "capo">, symbol: string): string =>
  playedSymbol(symbol, song.capo);

export const soundingSymbol = (song: Pick<SongAnalysis, "capo">, shown: string): string =>
  transposeSymbol(shown, song.capo);

/**
 * The fingering to draw. An edited chord loses its own shape, so borrow one from elsewhere in the
 * song that really gives this chord, or work out the usual one.
 */
export function shapeFor(song: ChordSong, chord: ChordEvent): ChordEvent["shape"] {
  if (chord.shape || chord.symbol === NO_CHORD) return chord.shape;
  const twin = song.chords.find((c) => c.shape !== null && c.symbol === chord.symbol);
  if (twin) return twin.shape;
  return (
    song.chords.find((c) => c.shape && shapeMatches(c.shape, chord.symbol, song.tuning, song.capo))
      ?.shape ?? usualVoicing(chord.symbol, song.tuning, song.capo)
  );
}

/** Every different chord in the song, most used first. */
export function songChords(song: Pick<SongAnalysis, "chords">): string[] {
  const counts = new Map<string, number>();
  for (const { symbol } of song.chords) counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([symbol]) => symbol);
}

export interface Fingering {
  /** Lowest fret drawn. 0 = the nut is on top. */
  baseFret: number;
  /** String 6 (lowest) first, the way diagrams are drawn. Null = not played, 0 = open. */
  frets: (number | null)[];
  rows: number;
}

/** Moves a high shape up to the top of the grid. */
export function fingeringOf(shape: readonly (number | null)[]): Fingering {
  const frets = [...shape].reverse();
  const pressed = frets.filter((fret): fret is number => fret !== null && fret > 0);
  const highest = Math.max(0, ...pressed);
  const lowest = pressed.length > 0 ? Math.min(...pressed) : 0;
  const baseFret = highest <= 4 ? 0 : lowest;
  const rows = Math.max(4, baseFret === 0 ? highest : highest - baseFret + 1);
  return { baseFret, frets, rows };
}

/** `x32010`, or with dashes when a fret has two digits. */
export function spokenShape(shape: readonly (number | null)[]): string {
  const parts = [...shape].reverse().map((fret) => (fret === null ? "x" : String(fret)));
  return parts.some((part) => part.length > 1) ? parts.join("-") : parts.join("");
}
