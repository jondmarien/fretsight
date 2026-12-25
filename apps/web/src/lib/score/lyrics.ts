import type { LyricLine } from "@fretsight/schema";
import { lastAtOrBefore } from "../player/timeline.ts";

/** The space under one line of music, relative to the score element. */
export interface LyricRow {
  left: number;
  right: number;
  top: number;
}

/** A moment of the song on the page. */
export interface Spot {
  row: number;
  x: number;
}

/** The part of a sung line that stands under one line of music. */
export interface LyricPiece {
  line: number;
  text: string;
  left: number;
  top: number;
  width: number;
}

/** LRCLIB does not say when a line ends, only when the next one starts. Nobody sings slower than this. */
const LONGEST_WORD_MS = 700;

const wordsOf = ({ text }: LyricLine): string[] => text.split(" ").filter(Boolean);

const endOf = (line: LyricLine, next: LyricLine | undefined): number =>
  Math.min(
    next?.atMs ?? Number.POSITIVE_INFINITY,
    line.atMs + wordsOf(line).length * LONGEST_WORD_MS,
  );

/** Index of the line being sung, or -1. */
export function lyricLineAt(lines: readonly LyricLine[], ms: number): number {
  const index = lastAtOrBefore(lines, ms, ({ atMs }) => atMs);
  const line = lines[index];
  return line && ms < endOf(line, lines[index + 1]) ? index : -1;
}

/** Every line starts under the beat it is sung on. Where the music goes on in the next row, so do the words. */
export function placeLyrics(
  lines: readonly LyricLine[],
  rows: readonly LyricRow[],
  spotOf: (ms: number) => Spot | null,
): LyricPiece[] {
  return lines.flatMap((line, i) => {
    const words = wordsOf(line);
    const start = spotOf(line.atMs);
    if (words.length === 0 || !start) return [];
    const following = lines[i + 1];
    const end = spotOf(endOf(line, following)) ?? start;
    const next = following ? spotOf(following.atMs) : null;

    const parts = rows.slice(start.row, end.row + 1).map((row, n) => {
      const left = n === 0 ? start.x : row.left;
      return { ...row, left, sungTo: start.row + n === end.row ? end.x : row.right };
    });
    const total = parts.reduce((sum, { left, sungTo }) => sum + sungTo - left, 0);
    let covered = 0;
    let used = 0;
    return parts.flatMap(({ left, right, top, sungTo }, n) => {
      covered += sungTo - left;
      const upTo =
        n === parts.length - 1 ? words.length : Math.round((words.length * covered) / total);
      const text = words.slice(used, upTo).join(" ");
      used = upTo;
      const until = next?.row === start.row + n ? next.x : right;
      return text ? [{ line: i, text, left, top, width: until - left }] : [];
    });
  });
}

const STORAGE_KEY = "fretsight-lyrics";

export function savedLyricsOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export function saveLyricsOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Without storage the choice is only kept until the page closes.
  }
}
