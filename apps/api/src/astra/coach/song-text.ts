import type { ArrangementId, SongAnalysis } from "@fretsight/schema";
import { NO_CHORD, noteName, playedSymbol } from "@fretsight/score";
import { quoted } from "../quoting.ts";
import { barLength, barText, sixteenths } from "./notation.ts";

/** Bars the player asked about, 0-based. `end` is exclusive. */
export interface BarRange {
  start: number;
  end: number;
}

/** Roughly 10,000 tokens. Of a longer song the rest is only summed up. */
export const MAX_TAB_CHARACTERS = 16_000;

function chordsOf(song: SongAnalysis): Map<number, string[]> {
  const chords = new Map<number, string[]>();
  for (const { bar, tick, symbol } of song.chords) {
    const list = chords.get(bar) ?? [];
    list.push(`${symbol}@${sixteenths(tick)}`);
    chords.set(bar, list);
  }
  return chords;
}

/** The whole song as one line of chords per section, so the model knows what surrounds the bars. */
function outline(song: SongAnalysis, near: BarRange): string[] {
  const chords = Map.groupBy(song.chords, (chord) => chord.bar);
  const bars = (start: number, end: number): string =>
    song.bars
      .slice(start, end)
      .map((bar) => (chords.get(bar.index) ?? []).map((chord) => chord.symbol).join(" ") || "%")
      .join(" | ");
  const sections =
    song.sections.length > 0
      ? song.sections
      : [{ name: "Song", startBar: 0, endBar: song.bars.length }];
  return sections.map(({ name, startBar, endBar }) => {
    const start = Math.max(startBar, near.start);
    const end = Math.min(endBar, near.end);
    const title = `${quoted(name)} bars ${startBar + 1}-${endBar}`;
    if (start >= end) return title;
    const part = start > startBar || end < endBar ? `, here ${start + 1}-${end}` : "";
    return `${title}${part}: ${bars(start, end)}`;
  });
}

function shapes(song: SongAnalysis): string[] {
  if (song.capo === 0) return [];
  const symbols = [...new Set(song.chords.map((chord) => chord.symbol))];
  const pairs = symbols
    .filter((symbol) => symbol !== NO_CHORD)
    .map((symbol) => `${symbol}=${playedSymbol(symbol, song.capo)}`);
  return pairs.length > 0 ? [`shapes fingered above the capo: ${pairs.join(" ")}`] : [];
}

/**
 * The song for the model: facts, an outline, and the tab of the range. Returns the bars that are really
 * shown, because only those may be changed.
 */
export function songText(
  song: SongAnalysis,
  arrangementId: ArrangementId,
  range: BarRange,
  maxCharacters = MAX_TAB_CHARACTERS,
  chordsNearby = Infinity,
): { text: string; shown: BarRange } {
  const { tab, end } = tabLines(song, arrangementId, range, maxCharacters);
  const { key, tuning } = song;
  const text = [
    "<song>",
    `title: ${quoted(song.title)}`,
    ...(song.artist ? [`artist: ${quoted(song.artist)}`] : []),
    `key: ${key ? `${key.tonic} ${key.mode}` : "unknown"}, tempo: ${Math.round(song.tempoBpm)}`,
    `tuning, string 1 to 6: ${tuning.strings.map((pitch) => noteName(pitch)).join(" ")}, capo: ${song.capo}`,
    ...shapes(song),
    `OUTLINE, sounding chords, ${song.bars.length} bars`,
    ...outline(song, { start: range.start - chordsNearby, end: end + chordsNearby }),
    `TAB of the "${arrangementId}" arrangement, bars ${range.start + 1} to ${end}`,
    ...tab,
    "</song>",
  ].join("\n");
  return { text, shown: { start: range.start, end } };
}

/** Bars that the coach proposed and nobody has accepted, so they are not in the tab of the song. */
export function draftText(
  draft: SongAnalysis,
  arrangementId: ArrangementId,
  range: BarRange,
  maxCharacters = MAX_TAB_CHARACTERS,
): string {
  const { tab } = tabLines(draft, arrangementId, range, maxCharacters);
  return ["<song>", "YOUR PROPOSAL, not in the tab yet", ...tab, "</song>"].join("\n");
}

/** One line for each bar, for as many as there is room for. */
function tabLines(
  song: SongAnalysis,
  arrangementId: ArrangementId,
  range: BarRange,
  maxCharacters: number,
): { tab: string[]; end: number } {
  const arrangement = song.arrangements.find((item) => item.id === arrangementId);
  const chords = chordsOf(song);
  const firstBarWith = new Map<string, number>();
  const tab: string[] = [];
  let size = 0;
  let end = range.start;
  for (; end < range.end; end++) {
    const tabBar = arrangement?.bars[end];
    const bar = song.bars[end];
    if (!tabBar || !bar) break;
    const notes = barText(tabBar);
    const same = firstBarWith.get(notes);
    if (same === undefined && notes !== "rest") firstBarWith.set(notes, end + 1);
    const line = [
      `${end + 1}`,
      `(${barLength(bar)})`,
      `[${chords.get(end)?.join(" ") ?? ""}]`,
      same === undefined ? notes : `same notes as bar ${same}`,
    ].join(" ");
    size += line.length;
    if (size > maxCharacters && end > range.start) break;
    tab.push(line);
  }
  return { tab, end };
}
