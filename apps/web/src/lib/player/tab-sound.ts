import type { ArrangementId, SongAnalysis } from "@fretsight/schema";
import { barTicks } from "@fretsight/schema";
import { timeOf } from "@fretsight/score";
import type { SoundSink } from "./cues.ts";

/** One note of the tab at its place in the recording. */
export interface TabSound {
  ms: number;
  midi: number;
  lengthMs: number;
}

export interface StringSink extends SoundSink {
  pluck(at: number, midi: number, seconds: number): void;
}

/** A pick crosses one string after the other. */
const STRUM_GAP_MS = 14;
const RING_MS = 1800;

/** The tab as sounds, in order of time and in the key of the recording. */
export function tabSounds(song: SongAnalysis, id: ArrangementId): TabSound[] {
  const bars = song.arrangements.find((a) => a.id === id)?.bars ?? [];
  const sounds = bars.flatMap((tabBar) => {
    const bar = song.bars[tabBar.index];
    if (!bar) return [];
    return tabBar.beats.flatMap(({ tick, durationTicks, notes, strum }) => {
      const startMs = timeOf(song, bar.index, tick);
      const endMs = timeOf(song, bar.index, Math.min(barTicks(bar), tick + durationTicks));
      // A down stroke starts on the lowest string, which is string 6.
      const inOrder = notes.toSorted((a, b) =>
        strum === "up" ? a.string - b.string : b.string - a.string,
      );
      return inOrder.map((note, i) => ({
        ms: startMs + (strum ? i * STRUM_GAP_MS : 0),
        midi: note.midi - song.transpose,
        lengthMs: note.letRing ? Math.max(RING_MS, endMs - startMs) : endMs - startMs,
      }));
    });
  });
  return sounds.sort((a, b) => a.ms - b.ms);
}
