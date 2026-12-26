import type { InterpretRequest } from "@fretsight/schema";
import type { PlacedNote } from "./evidence.ts";

/** About one and a half minutes of busy playing. Longer lists take too long to answer. */
const MAX_NOTES = 800;
const MAX_BEATS = 256;
const CONTEXT_BARS = 2;
const LONGEST_BAR = 16;
const USUAL_BAR = 4;
/** The longest one the grid writes, see `music/grid.py`. */
const LONGEST_METER = 7;

/** Beat ranges; ends are exclusive. */
export interface Passage {
  start: number;
  end: number;
  /** `start` and `end` with a few bars on either side, shown so the edges make sense. */
  contextStart: number;
  contextEnd: number;
}

/** First beats of bars, with extra ones where the beat tracker found no bar for a long time. */
function barStarts({ beatsMs, downbeats }: InterpretRequest): number[] {
  const known = [...new Set([0, ...downbeats])].toSorted((a, b) => a - b);
  return known.flatMap((start, i) => {
    const end = known[i + 1] ?? beatsMs.length;
    const starts = [start];
    if (end - start > LONGEST_BAR)
      for (let beat = start + USUAL_BAR; beat < end; beat += USUAL_BAR) starts.push(beat);
    return starts;
  });
}

/** Beats in the longest bar that was heard. A longer stretch means that a bar line was missed. */
export const longestBar = (downbeats: readonly number[]): number =>
  Math.max(
    USUAL_BAR,
    ...downbeats
      .slice(1)
      .map((beat, i) => beat - (downbeats[i] ?? 0))
      .filter((length) => length <= LONGEST_METER),
  );

/**
 * Cuts a song at bar lines into parts of about equal weight that one request can answer well. `finer`
 * makes that many times as many.
 */
export function splitIntoPassages(
  request: InterpretRequest,
  placed: PlacedNote[],
  finer = 1,
): Passage[] {
  const beats = request.beatsMs.length;
  const bars = barStarts(request);
  const parts =
    finer * Math.max(1, Math.ceil(placed.length / MAX_NOTES), Math.ceil(beats / MAX_BEATS));

  const notesPerBeat = Map.groupBy(placed, (item) => item.beat);
  const weights = bars.map((start, i) => {
    let weight = 0;
    for (let beat = start; beat < (bars[i + 1] ?? beats); beat++)
      weight += 1 / MAX_BEATS + (notesPerBeat.get(beat)?.length ?? 0) / MAX_NOTES;
    return weight;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);

  const cuts = [0];
  let passed = 0;
  weights.forEach((weight, bar) => {
    if (bar > 0 && passed >= (total * cuts.length) / parts) cuts.push(bar);
    passed += weight;
  });
  return cuts.map((bar, i) => {
    const nextCut = cuts[i + 1] ?? bars.length;
    return {
      start: bars[bar] ?? 0,
      end: bars[nextCut] ?? beats,
      contextStart: bars[Math.max(0, bar - CONTEXT_BARS)] ?? 0,
      contextEnd: bars[nextCut + CONTEXT_BARS] ?? beats,
    };
  });
}
