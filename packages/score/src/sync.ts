import { type Bar, barTicks, type ChordEvent, type SongAnalysis } from "@fretsight/schema";
import { type Meter, meterTicks } from "./note-values.ts";

/** Structurally the same as alphaTab's `FlatSyncPoint`, including its spelling. */
export interface FlatSyncPoint {
  barIndex: number;
  barOccurence: number;
  barPosition: number;
  millisecondOffset: number;
}

export interface Location {
  bar: number;
  /** 0-based beat in the bar. */
  beat: number;
  /** Whole ticks from the start of the bar. */
  tick: number;
}

export interface BeatTime {
  ms: number;
  bar: number;
  /** 0-based; 0 is the accented one. */
  beat: number;
  /** In a silent lead-in or tail bar. */
  filler: boolean;
}

type Timed = Pick<SongAnalysis, "bars" | "syncOffsetMs">;
type Synced = {
  bars: Meter[];
} & Pick<SongAnalysis, "syncPoints" | "syncOffsetMs">;

const round = (value: number, decimals: number): number =>
  Math.round(value * 10 ** decimals) / 10 ** decimals;

const flat = (barIndex: number, position: number, ms: number): FlatSyncPoint => ({
  barIndex,
  barOccurence: 0,
  barPosition: round(position, 6),
  millisecondOffset: round(ms, 3),
});

/**
 * Sync points for alphaTab with the user's offset applied. An early offset can push the start of
 * the score before the audio begins. The score position that sounds at 1 ms is then computed, so
 * that everything from there on stays exact while time still only moves forward from 0.
 */
export function toFlatSyncPoints(song: Synced): FlatSyncPoint[] {
  const points = song.syncPoints.map((p) => ({ ...p, ms: p.ms + song.syncOffsetMs }));
  const first = points[0];
  if (!first) return [];

  const result =
    first.ms >= 0
      ? points.map((p) => flat(p.barIndex, p.position, p.ms))
      : [
          flat(0, 0, 0),
          positionAt(song.bars, points, 1),
          ...points.filter((p) => p.ms > 1).map((p) => flat(p.barIndex, p.position, p.ms)),
        ];

  // Rounding can make very close points equal, and alphaTab divides by their distance.
  let last: FlatSyncPoint | undefined;
  return result.filter((point) => {
    const forward =
      !last ||
      (point.millisecondOffset > last.millisecondOffset &&
        point.barIndex + point.barPosition > last.barIndex + last.barPosition);
    if (forward) last = point;
    return forward;
  });
}

function positionAt(
  bars: Synced["bars"],
  points: SongAnalysis["syncPoints"],
  ms: number,
): FlatSyncPoint {
  const after = points.findIndex((p) => p.ms > ms);
  const from = points[after < 0 ? points.length - 1 : after - 1];
  const to = points[after];
  if (!from) return flat(0, 0, ms);
  if (!to) return flat(from.barIndex, from.position, ms);

  const lengths = bars.map(meterTicks);
  const length = (bar: number): number => lengths[bar] ?? 0;
  let ticks = to.position * length(to.barIndex) - from.position * length(from.barIndex);
  for (let bar = from.barIndex; bar < to.barIndex; bar++) ticks += length(bar);

  let bar = from.barIndex;
  let tick = from.position * length(bar) + (ticks * (ms - from.ms)) / (to.ms - from.ms);
  while (tick >= length(bar) && bar < to.barIndex) tick -= length(bar++);
  return flat(bar, Math.min(1, tick / length(bar)), ms);
}

/** Audio times of the beats, then of the bar's end, without the offset. */
const beatEdges = (bar: Bar): number[] => [bar.startMs, ...bar.beatsMs.slice(1), bar.endMs];

/** Index of the last item that starts at or before `value`, or 0. */
function lastAtOrBefore<T>(items: T[], value: number, start: (item: T) => number): number {
  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (start(items[middle] as T) <= value) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Where in the score a moment of the audio falls. Clamped to the first and last bar. */
export function locate(song: Timed, ms: number): Location {
  const time = ms - song.syncOffsetMs;
  const index = lastAtOrBefore(song.bars, time, (bar) => bar.startMs);
  const bar = song.bars[index];
  if (!bar) return { bar: 0, beat: 0, tick: 0 };

  const edges = beatEdges(bar);
  const beat = lastAtOrBefore(edges.slice(0, -1), time, (edge) => edge);
  const start = edges[beat] ?? bar.startMs;
  const end = edges[beat + 1] ?? bar.endMs;
  const progress = end > start ? Math.min(1, Math.max(0, (time - start) / (end - start))) : 0;
  const length = barTicks(bar);
  // The nudge keeps a time that came from `timeOf` from landing one tick early.
  const tick = Math.floor(((beat + progress) * length) / bar.numerator + 1e-6);
  // Only the last bar has an end of its own; elsewhere that tick is the start of the next bar.
  const isLast = index === song.bars.length - 1;
  return { bar: index, beat, tick: isLast ? tick : Math.min(tick, length - 1) };
}

/** Audio time of a place in the score, never before the audio starts. */
export function timeOf(song: Timed, barIndex: number, tick: number): number {
  const bar = song.bars[barIndex];
  if (!bar) throw new RangeError(`There is no bar ${barIndex}.`);
  const edges = beatEdges(bar);
  const beats = Math.min(bar.numerator, Math.max(0, (tick * bar.numerator) / barTicks(bar)));
  const beat = Math.min(bar.numerator - 1, Math.floor(beats));
  const start = edges[beat] ?? bar.startMs;
  const end = edges[beat + 1] ?? bar.endMs;
  return Math.max(0, start + (end - start) * (beats - beat) + song.syncOffsetMs);
}

/** The chord sounding at a moment, or null between chords. */
export function chordAt(song: Timed & Pick<SongAnalysis, "chords">, ms: number): ChordEvent | null {
  const { bar, tick } = locate(song, ms);
  return (
    song.chords.find((c) => c.bar === bar && c.tick <= tick && tick < c.tick + c.durationTicks) ??
    null
  );
}

/** Every beat for the metronome and count-in, leaving out those moved before the audio starts. */
export const beatTimes = (song: Timed): BeatTime[] =>
  song.bars.flatMap((bar) =>
    beatEdges(bar)
      .slice(0, -1)
      .map((edge, beat) => ({
        ms: edge + song.syncOffsetMs,
        bar: bar.index,
        beat,
        filler: bar.filler,
      }))
      .filter((beat) => beat.ms >= 0),
  );
