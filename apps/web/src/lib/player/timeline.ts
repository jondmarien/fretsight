/** Beat and bar times in media milliseconds, with the user's sync offset already applied. */
export interface TimelineBeat {
  ms: number;
  /** First beat of a bar. */
  downbeat: boolean;
}

export interface TimelineBar {
  startMs: number;
  endMs: number;
}

export interface Timeline {
  beats: readonly TimelineBeat[];
  bars: readonly TimelineBar[];
}

export const EMPTY_TIMELINE: Timeline = { beats: [], bars: [] };

/** Index of the last entry at or before `ms`, or -1. */
export function lastAtOrBefore<T>(
  items: readonly T[],
  ms: number,
  time: (item: T) => number,
): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (time(items[middle] as T) <= ms) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function barIndexAt(bars: readonly TimelineBar[], ms: number): number {
  return Math.max(
    0,
    lastAtOrBefore(bars, ms, (bar) => bar.startMs),
  );
}

/** How far into a bar "back" still means the previous bar, as on any music player. */
const RESTART_AFTER_MS = 600;

export function stepBar(bars: readonly TimelineBar[], ms: number, direction: -1 | 1): number {
  if (bars.length === 0) return ms;
  const index = barIndexAt(bars, ms);
  const bar = bars[index] as TimelineBar;
  if (direction === 1) return (bars[index + 1] ?? bar).startMs;
  if (ms - bar.startMs > RESTART_AFTER_MS) return bar.startMs;
  return (bars[index - 1] ?? bar).startMs;
}
