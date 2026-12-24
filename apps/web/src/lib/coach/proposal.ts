import type { ArrangementId, ChordEvent, Edit, SongAnalysis, TabBar } from "@fretsight/schema";
import { applyEdits, EditError } from "@fretsight/score";
import { inverseOf } from "../edit/inverse.ts";
import type { BarRange } from "../player/loop.ts";

/** What the song becomes if a proposal is accepted. */
export interface ProposedChange {
  song: SongAnalysis;
  /** The version of the tab it changes, so the right one can be shown. */
  arrangement: ArrangementId;
  /** Where something looks different, in order and without gaps inside a range. */
  bars: BarRange[];
}

/** Null when the edits do not fit this song (any more). */
export function proposeChange(
  song: SongAnalysis,
  edits: Edit[],
  viewed: ArrangementId,
): ProposedChange | null {
  let changed: SongAnalysis;
  try {
    changed = applyEdits(song, edits);
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  const arrangement =
    edits.flatMap((e) => ("arrangement" in e ? [e.arrangement] : []))[0] ?? viewed;
  return { song: changed, arrangement, bars: changedBars(song, changed, arrangement) };
}

/**
 * True when accepting would overwrite something the player changed after asking, or when the setup
 * the answer was written for is gone. Edits elsewhere in the song do no harm.
 */
export function isOutdated(asked: SongAnalysis, now: SongAnalysis, edits: Edit[]): boolean {
  if (asked === now) return false;
  const setup = ({ tuning, capo, transpose }: SongAnalysis) => [tuning.strings, capo, transpose];
  if (!sameContent(setup(asked), setup(now))) return true;
  try {
    // The inverse holds exactly what the edits are about to replace.
    return !sameContent(inverseOf(asked, edits), inverseOf(now, edits));
  } catch (error) {
    if (error instanceof EditError) return true;
    throw error;
  }
}

const sameContent = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function changedBars(
  before: SongAnalysis,
  after: SongAnalysis,
  arrangement: ArrangementId,
): BarRange[] {
  const barsOf = (song: SongAnalysis) =>
    song.arrangements.find((a) => a.id === arrangement)?.bars ?? [];
  const [old, now] = [barsOf(before), barsOf(after)];
  const [oldChords, nowChords] = [before, after].map((song) =>
    Map.groupBy(song.chords, (chord) => chord.bar),
  );
  const ranges: BarRange[] = [];
  after.bars.forEach((_, i) => {
    const same =
      (old[i] === now[i] || sameContent(musicOf(old[i]), musicOf(now[i]))) &&
      sameContent(harmonyOf(oldChords?.get(i)), harmonyOf(nowChords?.get(i)));
    if (same) return;
    const last = ranges.at(-1);
    if (last?.endBar === i) last.endBar = i + 1;
    else ranges.push({ startBar: i, endBar: i + 1 });
  });
  return ranges;
}

/** What is on paper. New ids for the same notes are not a change. */
const musicOf = (bar: TabBar | undefined) =>
  bar?.beats.map(({ tick, durationTicks, strum, notes }) => [
    tick,
    durationTicks,
    strum,
    notes
      .toSorted((a, b) => a.string - b.string)
      .map((n) => [n.string, n.fret, n.finger, n.technique, n.letRing]),
  ]);

const harmonyOf = (chords: ChordEvent[] | undefined) =>
  chords?.map(({ tick, durationTicks, symbol }) => [tick, durationTicks, symbol]);

/** The stretch to play so that every change is heard. */
export const spanOf = (bars: readonly BarRange[]): BarRange | null => {
  const [first, last] = [bars[0], bars.at(-1)];
  return first && last ? { startBar: first.startBar, endBar: last.endBar } : null;
};

/** `bars 10 to 13`, `bar 4 and bars 6 to 8`, or a count when it is all over the place. */
export function changedText(bars: readonly BarRange[], name: (range: BarRange) => string): string {
  const total = bars.reduce((sum, { startBar, endBar }) => sum + endBar - startBar, 0);
  if (bars.length === 0) return "";
  return bars.length > 2 ? `${total} bars` : bars.map(name).join(" and ");
}
