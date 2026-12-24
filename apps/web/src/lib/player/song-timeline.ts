import type { SongAnalysis } from "@fretsight/schema";
import { beatTimes } from "@fretsight/score";
import type { Timeline } from "./timeline.ts";

export function timelineOf(song: Pick<SongAnalysis, "bars" | "syncOffsetMs">): Timeline {
  const shift = (ms: number): number => Math.max(0, ms + song.syncOffsetMs);
  return {
    beats: beatTimes(song).map(({ ms, beat }) => ({ ms, downbeat: beat === 0 })),
    bars: song.bars.map((bar) => ({ startMs: shift(bar.startMs), endMs: shift(bar.endMs) })),
  };
}
