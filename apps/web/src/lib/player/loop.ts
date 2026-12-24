import type { Section } from "@fretsight/schema";
import type { TimelineBar } from "./timeline.ts";

/** Whole bars. `endBar` is exclusive, like sections. */
export interface BarRange {
  startBar: number;
  endBar: number;
}

export interface TimeRange {
  startMs: number;
  endMs: number;
}

export function clampRange(range: BarRange, barCount: number): BarRange {
  const startBar = Math.min(Math.max(0, Math.round(range.startBar)), Math.max(0, barCount - 1));
  const endBar = Math.min(Math.max(startBar + 1, Math.round(range.endBar)), barCount);
  return { startBar, endBar };
}

export function rangeTimes(bars: readonly TimelineBar[], range: BarRange): TimeRange | null {
  const first = bars[range.startBar];
  const last = bars[range.endBar - 1];
  if (!first || !last) return null;
  return { startMs: first.startMs, endMs: last.endMs };
}

/** What "loop" means before anything was chosen: the section being played, else four bars. */
export function rangeAround(
  sections: readonly Section[],
  barCount: number,
  barIndex: number,
): BarRange {
  const section = sections.find((s) => barIndex >= s.startBar && barIndex < s.endBar);
  if (section) return { startBar: section.startBar, endBar: section.endBar };
  return clampRange({ startBar: barIndex, endBar: barIndex + 4 }, barCount);
}

/** Moving past the end from inside jumps back. Someone who seeks beyond the loop is left alone. */
export function crossedEnd(range: TimeRange, previousMs: number, currentMs: number): boolean {
  return previousMs < range.endMs && currentMs >= range.endMs && previousMs >= range.startMs - 50;
}
