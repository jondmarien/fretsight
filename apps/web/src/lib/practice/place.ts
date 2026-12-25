import type { PracticePlace } from "@fretsight/schema";
import type { Player } from "../player/player.ts";
import { type BarRange, rangeTimes } from "../player/loop.ts";
import { barIndexAt, type TimelineBar } from "../player/timeline.ts";

/** Stopping this close to the end means the song is over, and next time begins at the start. */
const END_MS = 1000;

export const barsName = ({ startBar, endBar }: BarRange): string =>
  endBar - startBar === 1 ? `bar ${endBar}` : `bars ${startBar + 1} to ${endBar}`;

export function placeOf(player: Player): PracticePlace {
  const { durationMs, rate, loop } = player.state.get();
  const { positionMs } = player;
  const atEnd = durationMs > 0 && positionMs > durationMs - END_MS && !loop;
  return { positionMs: atEnd ? 0 : Math.max(0, Math.round(positionMs)), rate, loop };
}

/** The place as this song still has it, or null when it is no better than the start. */
export function worthResuming(
  place: PracticePlace,
  bars: readonly TimelineBar[],
): PracticePlace | null {
  const loop = place.loop && rangeTimes(bars, place.loop) ? place.loop : null;
  // The loop is gone with the bars it had, so the rest is about another version of the song.
  if (place.loop && !loop) return null;
  const last = bars.at(-1);
  if (!last || place.positionMs >= last.endMs) return null;
  const atStart = place.positionMs < (bars[0]?.endMs ?? 0);
  return atStart && place.rate === 1 && !loop ? null : place;
}

/** Where somebody is again, in words: `bar 12, looping bars 9 to 12 at 75%`. */
export function placeText(place: PracticePlace, bars: readonly TimelineBar[]): string {
  const loop = place.loop ? `, looping ${barsName(place.loop)}` : "";
  const speed = place.rate === 1 ? "" : ` at ${Math.round(place.rate * 100)}%`;
  return `bar ${barIndexAt(bars, place.positionMs) + 1}${loop}${speed}`;
}
