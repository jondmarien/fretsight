import type { ChordEvent, SongAnalysis } from "@fretsight/schema";
import { NO_CHORD, timeOf } from "@fretsight/score";
import { lastAtOrBefore, type TimelineBeat } from "./player/timeline.ts";

export interface ChordSpan {
  chord: ChordEvent;
  startMs: number;
  endMs: number;
}

export function chordTrack(
  song: Pick<SongAnalysis, "chords" | "bars" | "syncOffsetMs">,
): ChordSpan[] {
  return song.chords
    .map((chord) => ({
      chord,
      startMs: timeOf(song, chord.bar, chord.tick),
      endMs: timeOf(song, chord.bar, chord.tick + chord.durationTicks),
    }))
    .sort((a, b) => a.startMs - b.startMs);
}

/** Index of the chord sounding now, or -1 before the first one and in gaps. */
export function spanIndexAt(spans: readonly ChordSpan[], ms: number): number {
  const index = lastAtOrBefore(spans, ms, (span) => span.startMs);
  const span = spans[index];
  return span && ms < span.endMs ? index : -1;
}

/** The next chord the hand has to change to. A repeat of the current one is not a change. */
export function nextChangeAfter(spans: readonly ChordSpan[], ms: number): number {
  const at = lastAtOrBefore(spans, ms, (span) => span.startMs);
  const current = spanIndexAt(spans, ms) === -1 ? null : spans[at]?.chord.symbol;
  return spans.findIndex((span, i) => i > at && span.chord.symbol !== current);
}

/** The chord the hand came from, or -1. In a gap or a rest that is the one that just ended. */
export function lastChangeBefore(spans: readonly ChordSpan[], ms: number): number {
  const at = lastAtOrBefore(spans, ms, (span) => span.startMs);
  const sounding = spans[spanIndexAt(spans, ms)]?.chord.symbol;
  return spans.findLastIndex(
    ({ chord: { symbol } }, i) => i <= at && symbol !== sounding && symbol !== NO_CHORD,
  );
}
/** Beats left until `targetMs`, counting the one that is running. */
export function beatsUntil(beats: readonly TimelineBeat[], ms: number, targetMs: number): number {
  const time = (beat: TimelineBeat): number => beat.ms;
  // A hair of tolerance, because chord times and beat times are computed in different ways.
  return Math.max(0, lastAtOrBefore(beats, targetMs + 2, time) - lastAtOrBefore(beats, ms, time));
}
