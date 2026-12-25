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

/** How many lines of text there is room for under a line of music, unless even one bar needs more. */
const TEXT_LINES = 2;
const MOST_TEXT_LINES = 5;

/** The narrowest a text can be, in letters, to break into so many lines. */
function lettersFor(text: string, lines: number): number {
  const words = text.split(" ").map((word) => word.length);
  let width = Math.max(...words, Math.ceil(text.length / lines));
  for (; ; width++) {
    let used = 1;
    let at = -1;
    for (const length of words) {
      at += 1 + length;
      if (at > width) {
        used++;
        at = length;
      }
    }
    if (used <= lines) return width;
  }
}

const widthFor = (text: string, lines: number, scale: number): number =>
  (lettersFor(text, lines) * LETTER_EM + GAP_EM) * FONT_PX * scale;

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

/** How the music has to be drawn for the words to fit under it. */
export interface LyricFit {
  /** Lines of text under each line of music. */
  textLines: number;
  /** The first bars of all rows but the first. Empty where the rows can stay as they are. */
  rowStarts: readonly number[];
}

/**
 * Fast words, as in rap, need more room than a bar with a few notes takes. Then fewer bars go in a row.
 * `barWidths` are those of the music alone, and all sizes are those at 100 %.
 */
export function fitLyrics(
  lines: readonly LyricLine[],
  barOf: (ms: number) => number | null,
  barWidths: readonly number[],
  rowWidth: number,
): LyricFit {
  let textLines = TEXT_LINES;
  let needed = neededWidths(lines, barOf, barWidths.length, textLines);
  while (textLines < MOST_TEXT_LINES && needed.some((width) => width > rowWidth))
    needed = neededWidths(lines, barOf, barWidths.length, ++textLines);

  const rows = fillRows([barWidths], rowWidth);
  const fits = [0, ...rows].every((start, i, starts) => {
    const inRow = needed.slice(start, starts[i + 1]);
    return inRow.reduce((sum, width) => sum + width, 0) <= rowWidth;
  });
  return { textLines, rowStarts: fits ? [] : fillRows([barWidths, needed], rowWidth) };
}

/** The room the words of each bar need. A sung line that runs over several bars is shared out. */
function neededWidths(
  lines: readonly LyricLine[],
  barOf: (ms: number) => number | null,
  barCount: number,
  textLines: number,
): number[] {
  const needed = Array.from({ length: barCount }, () => 0);
  for (const [i, line] of lines.entries()) {
    const words = wordsOf(line);
    if (words.length === 0) continue;
    const width = widthFor(words.join(" "), textLines, 1);
    const letters = words.reduce((sum, word) => sum + word.length, 0);
    for (const [n, ms] of wordStarts(lines, i).entries()) {
      const bar = barOf(ms);
      if (bar !== null && bar < barCount)
        needed[bar]! += (width * (words[n]?.length ?? 0)) / letters;
    }
  }
  return needed;
}

/** Puts as many bars in each row as fit by every measure. Returns the first bars of all but the first. */
function fillRows(measures: readonly (readonly number[])[], rowWidth: number): number[] {
  const starts: number[] = [];
  let used = measures.map(() => 0);
  for (let bar = 0; bar < (measures[0]?.length ?? 0); bar++) {
    const next = measures.map((widths, i) => used[i]! + widths[bar]!);
    // Widths of bars that were drawn as one row add up to a hair more than the row.
    const isFull = next.some((width) => width > rowWidth + 1) && used.some((width) => width > 0);
    if (isFull) starts.push(bar);
    used = isFull ? measures.map((widths) => widths[bar]!) : next;
  }
  return starts;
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
  // Few lines of text, because the next line of music is right below. More only where they must be.
  let lines = TEXT_LINES;
  const widths = (): number[] => row.map((piece) => widthFor(piece.text, lines, scale));
  let least = widths();
  while (lines < MOST_TEXT_LINES && least.reduce((sum, width) => sum + width, 0) > right - left) {
    lines++;
    least = widths();
  }
  for (const [i, piece] of row.entries()) {
    const before = row[i - 1];
    if (before) piece.left = Math.max(piece.left, before.left + least[i - 1]!);
  }
  let limit = right;
  for (const [i, piece] of [...row.entries()].toReversed()) {
    piece.left = Math.max(left, Math.min(piece.left, limit - least[i]!));
    limit = piece.left;
  }
  for (const [i, piece] of row.entries()) {
    const end = Math.max(ends[i]!, piece.left + least[i]!);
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
