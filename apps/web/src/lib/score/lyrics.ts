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
 * When each word of a line starts. Mostly only the start of a line is known, and then its words share
 * the time by their length.
 */
function wordStarts(lines: readonly LyricLine[], index: number): number[] {
  const line = lines[index];
  if (!line) return [];
  if (line.wordsMs) return line.wordsMs;
  const words = wordsOf(line);
  const total = words.reduce((sum, word) => sum + word.length + 1, 0);
  const lasts = endOf(line, lines[index + 1]) - line.atMs;
  let before = 0;
  return words.map((word) => {
    const start = line.atMs + Math.round((before / total) * lasts);
    before += word.length + 1;
    return start;
  });
}

/** Index of the word being sung in this line, or -1. */
export function lyricWordAt(lines: readonly LyricLine[], index: number, ms: number): number {
  const starts = wordStarts(lines, index);
  return starts.length === 0
    ? -1
    : Math.max(
        0,
        starts.findLastIndex((start) => start <= ms),
      );
}

/**
 * Every line starts under the beat it is sung on. Where the music goes on in the next row, so do the
 * words, each in the row it is sung in.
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
    const next = following ? spotOf(following.atMs) : null;
    const rowOf = wordStarts(lines, i).map((ms) => spotOf(ms)?.row ?? start.row);
    const firstRow = Math.min(start.row, ...rowOf);

    return rows.slice(firstRow, Math.max(...rowOf) + 1).flatMap(({ left, right, top }, n) => {
      const row = firstRow + n;
      const firstWord = rowOf.indexOf(row);
      if (firstWord === -1) return [];
      const text = words.slice(firstWord, rowOf.lastIndexOf(row) + 1).join(" ");
      const from = row === start.row ? start.x : left;
      const until = next?.row === row ? next.x : right;
      return [{ line: i, text, firstWord, left: from, top, width: until - from }];
    });
  });
  for (const { left, right, top } of rows)
    spread(
      pieces.filter((piece) => piece.top === top),
      { left, right },
      scale,
    );
  return pieces;
}

/**
 * Moves the words in one row apart where they would lie on each other: later ones to the right, and
 * back to the left where the row ends.
 */
function spread(
  row: LyricPiece[],
  { left, right }: Pick<LyricRow, "left" | "right">,
  scale: number,
) {
  const ends = row.map((piece) => piece.left + piece.width);
  for (const [i, piece] of row.entries()) {
    const before = row[i - 1];
    if (before) piece.left = Math.max(piece.left, before.left + leastWidth(before.text, scale));
  }
  let limit = right;
  for (const piece of row.toReversed()) {
    piece.left = Math.max(left, Math.min(piece.left, limit - leastWidth(piece.text, scale)));
    limit = piece.left;
  }
  for (const [i, piece] of row.entries()) {
    const end = Math.max(ends[i]!, piece.left + leastWidth(piece.text, scale));
    piece.width = Math.min(end, row[i + 1]?.left ?? right) - piece.left;
  }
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
