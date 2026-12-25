import { barTicks, type LyricLine, type SongAnalysis } from "@fretsight/schema";
import { locate } from "@fretsight/score";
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

/** A moment of the recording as a bar and a share of it, by the measured beats, like the cursor. */
export function barShareAt(
  song: Pick<SongAnalysis, "bars" | "syncOffsetMs">,
  ms: number,
): { bar: number; share: number } | null {
  const { bar, tick } = locate(song, ms);
  const meter = song.bars[bar];
  return meter ? { bar, share: tick / barTicks(meter) } : null;
}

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

/** One choice for each account: it lets the server tell LRCLIB what somebody is playing. */
const keyOf = (userId: string): string => `fretsight-lyrics-${userId}`;

export function savedLyricsOn(userId: string): boolean {
  try {
    return localStorage.getItem(keyOf(userId)) === "on";
  } catch {
    return false;
  }
}

export function saveLyricsOn(userId: string, on: boolean): void {
  try {
    localStorage.setItem(keyOf(userId), on ? "on" : "off");
  } catch {
    // Without storage the choice is only kept until the page closes.
  }
}
