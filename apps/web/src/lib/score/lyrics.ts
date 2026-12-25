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
  /** Where its first word is in the sung line. */
  firstWord: number;
  left: number;
  top: number;
  width: number;
}

/** LRCLIB does not say when a line ends, only when the next one starts. Nobody sings slower than this. */
const LONGEST_WORD_MS = 700;

/** The size of the words at 100 %, as in the styles, and the widest a letter gets on average, in bold. */
const FONT_PX = 14;
const LETTER_EM = 0.62;
const GAP_EM = 0.5;

/** A line breaks between words, so it needs at least the room of its longest one. */
const leastWidth = (text: string, scale: number): number =>
  (Math.max(...text.split(" ").map((word) => word.length)) * LETTER_EM + GAP_EM) * FONT_PX * scale;

const wordsOf = ({ text }: LyricLine): string[] => text.split(" ").filter(Boolean);

const endOf = (line: LyricLine, next: LyricLine | undefined): number =>
  Math.min(
    next?.atMs ?? Number.POSITIVE_INFINITY,
    line.wordsMs
      ? (line.wordsMs.at(-1) ?? line.atMs) + LONGEST_WORD_MS
      : line.atMs + wordsOf(line).length * LONGEST_WORD_MS,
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

/**
 * Index of the word being sung in this line. Mostly only the start of a line is known, and then its
 * words share the time by their length.
 */
export function lyricWordAt(lines: readonly LyricLine[], index: number, ms: number): number {
  const line = lines[index];
  if (!line) return -1;
  if (line.wordsMs)
    return Math.max(
      0,
      line.wordsMs.findLastIndex((start) => start <= ms),
    );
  const words = wordsOf(line);
  const lengths = words.map((word) => word.length + 1);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let left = ((ms - line.atMs) / (endOf(line, lines[index + 1]) - line.atMs)) * total;
  const at = lengths.findIndex((length) => (left -= length) < 0);
  return at === -1 ? words.length - 1 : at;
}

/**
 * Every line starts under the beat it is sung on. Where the music goes on in the next row, so do the
 * words. A line that comes too soon after a short one moves over, so that both can be read.
 */
export function placeLyrics(
  lines: readonly LyricLine[],
  rows: readonly LyricRow[],
  spotOf: (ms: number) => Spot | null,
  scale = 1,
): LyricPiece[] {
  const pieces = lines.flatMap((line, i) => {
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
      const firstWord = used;
      const text = words.slice(used, upTo).join(" ");
      used = upTo;
      const until = next?.row === start.row + n ? next.x : right;
      return text ? [{ line: i, text, firstWord, left, top, width: until - left }] : [];
    });
  });
  for (const [i, piece] of pieces.entries()) {
    const before = pieces[i - 1];
    if (before?.top !== piece.top) continue;
    const free = before.left + leastWidth(before.text, scale);
    if (free <= piece.left) continue;
    piece.width -= free - piece.left;
    piece.left = free;
  }
  return pieces;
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
