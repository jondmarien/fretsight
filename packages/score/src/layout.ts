import {
  type Arrangement,
  type ArrangementId,
  type ChordEvent,
  type SongAnalysis,
  type TabBeat,
} from "@fretsight/schema";
import { type Meter, meterTicks, type Piece, SMALLEST_TICKS, toPieces } from "./note-values.ts";

/** What rendering needs. Both a full analysis and a shared song fit; only the former can sync. */
export type ScoreSource = Pick<
  SongAnalysis,
  "title" | "artist" | "tempoBpm" | "sections" | "chords" | "tuning" | "capo" | "arrangements"
> & {
  bars: Meter[];
} & Partial<Pick<SongAnalysis, "syncPoints" | "syncOffsetMs">>;

/** One beat as alphaTab sees it. Its index in the bar is alphaTab's beat index. */
export interface ScoreBeat extends Piece {
  /** Our beat this symbol belongs to. Null for a gap between beats. */
  source: TabBeat | null;
  /** True when it only prolongs the previous symbol of the same beat. */
  continued: boolean;
  /** Chord name to print above it. */
  chord: ChordEvent | null;
}

export function findArrangement(song: ScoreSource, id: ArrangementId): Arrangement {
  const arrangement = song.arrangements.find((a) => a.id === id);
  if (!arrangement) throw new RangeError(`This song has no "${id}" arrangement.`);
  return arrangement;
}

/** Analysis is on a sixteenth grid already; this only guards against data that is not. */
const snap = (tick: number): number => Math.round(tick / SMALLEST_TICKS) * SMALLEST_TICKS;

/** Chords worth printing, by bar: a name is repeated only after a change, a gap or a new section. */
export function printedChords(song: ScoreSource): Map<number, ChordEvent[]> {
  const byBar = new Map<number, ChordEvent[]>();
  const sectionStarts = new Set(song.sections.map((s) => s.startBar));
  const inOrder = [...song.chords].sort((a, b) => a.bar - b.bar || a.tick - b.tick);
  let previous: ChordEvent | undefined;
  for (const chord of inOrder) {
    const continues =
      previous !== undefined &&
      !(chord.tick === 0 && sectionStarts.has(chord.bar)) &&
      previous.symbol === chord.symbol &&
      follows(song, previous, chord);
    if (!continues) byBar.set(chord.bar, [...(byBar.get(chord.bar) ?? []), chord]);
    previous = chord;
  }
  return byBar;
}

function follows(song: ScoreSource, previous: ChordEvent, next: ChordEvent): boolean {
  const end = previous.tick + previous.durationTicks;
  if (next.bar === previous.bar) return next.tick <= end;
  const bar = song.bars[previous.bar];
  return (
    bar !== undefined && next.bar === previous.bar + 1 && next.tick === 0 && end >= meterTicks(bar)
  );
}

interface Span {
  start: number;
  end: number;
  source: TabBeat | null;
}

/** The bar as a gapless run of beats and rests. */
function fillGaps(beats: TabBeat[], length: number): Span[] {
  const spans: Span[] = [];
  let position = 0;
  for (const beat of beats) {
    const start = Math.max(position, snap(beat.tick));
    const end = Math.min(length, snap(beat.tick + beat.durationTicks));
    if (end <= start) continue;
    if (start > position) spans.push({ start: position, end: start, source: null });
    spans.push({ start, end, source: beat });
    position = end;
  }
  if (position < length) spans.push({ start: position, end: length, source: null });
  return spans;
}

/**
 * The symbols of one bar, exactly as `toAlphaTex` writes them. Held notes are divided where the
 * chord changes, because alphaTab can only print a chord name on a beat.
 */
export function layoutBar(meter: Meter, beats: TabBeat[], chords: ChordEvent[]): ScoreBeat[] {
  const length = meterTicks(meter);
  const chordAt = new Map(
    chords.filter((c) => snap(c.tick) < length).map((c) => [snap(c.tick), c] as const),
  );
  const changes = [...chordAt.keys()].sort((a, b) => a - b);

  return fillGaps(beats, length).flatMap(({ start, end, source }) => {
    const kind = source && source.notes.length > 0 ? "note" : "rest";
    const cuts = [start, ...changes.filter((tick) => tick > start && tick < end), end];
    return cuts.slice(0, -1).flatMap((from, i) =>
      toPieces(from, (cuts[i + 1] ?? end) - from, meter, kind).map((piece) => ({
        ...piece,
        source,
        continued: piece.tick > start,
        chord: chordAt.get(piece.tick) ?? null,
      })),
    );
  });
}
