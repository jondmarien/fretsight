const WHOLE_TICKS = 3840;
const SHORTEST_VALUE = 256;
/** A 256th note, the shortest value alphaTab can write. Every bar is a whole number of these. */
export const SMALLEST_TICKS = WHOLE_TICKS / SHORTEST_VALUE;

/** Looser than the schema's bar, because shared songs type the denominator as any integer. */
export interface Meter {
  numerator: number;
  denominator: number;
}

export const meterTicks = ({ numerator, denominator }: Meter): number =>
  (numerator * WHOLE_TICKS) / denominator;

export interface NoteValue {
  /** 1 = whole, 2 = half, 4 = quarter and so on. */
  value: number;
  dotted: boolean;
}

export interface Piece extends NoteValue {
  tick: number;
  durationTicks: number;
}

/** Every length one symbol can show, by its ticks. */
const SINGLE_VALUES = new Map<number, NoteValue>();
for (let value = 1; value <= SHORTEST_VALUE; value *= 2) {
  SINGLE_VALUES.set(WHOLE_TICKS / value, { value, dotted: false });
  if (value < SHORTEST_VALUE)
    SINGLE_VALUES.set((WHOLE_TICKS / value) * 1.5, { value, dotted: true });
}

/** 6/8, 9/8, 12/8: felt in groups of three rather than in single beats. */
const isCompound = ({ numerator, denominator }: Meter): boolean =>
  denominator >= 8 && numerator > 3 && numerator % 3 === 0;

/** Distances between accents, strongest first. Notes are divided at the strongest one they cross. */
function accentLevels(meter: Meter): number[] {
  const beat = WHOLE_TICKS / meter.denominator;
  const group = isCompound(meter) ? beat * 3 : beat;
  const groups = meterTicks(meter) / group;
  const levels = [group];
  if (groups > 2 && groups % 2 === 0) levels.unshift((group * groups) / 2);
  for (let level = group === beat ? beat / 2 : beat; level >= SMALLEST_TICKS; level /= 2)
    levels.push(level);
  return levels;
}

/** Rests, unlike notes, are written so that every group of beats stays visible. */
function restReadsWell(tick: number, ticks: number, value: NoteValue, meter: Meter): boolean {
  if (!isCompound(meter)) return !value.dotted && tick % ticks === 0;
  const group = (WHOLE_TICKS / meter.denominator) * 3;
  if (ticks >= group) return tick % group === 0 && ticks % group === 0;
  return !value.dotted && Math.floor(tick / group) === Math.floor((tick + ticks - 1) / group);
}

function splitPoint(tick: number, end: number, levels: number[]): number {
  for (const level of levels) {
    const first = (Math.floor(tick / level) + 1) * level;
    if (first >= end) continue;
    // The longest opening that one symbol can show, so that a tie joins as few notes as possible.
    for (let at = Math.ceil(end / level) * level - level; at > first; at -= level)
      if (SINGLE_VALUES.has(at - tick)) return at;
    return first;
  }
  throw new RangeError(`Cannot divide ${tick} to ${end}`);
}

/**
 * Writes a span of a bar as the symbols that show it: one plain or dotted value when there is one,
 * otherwise several to be tied together (or, for a rest, placed side by side). The pieces always
 * add up to exactly `durationTicks`. Both arguments must be multiples of `SMALLEST_TICKS`.
 */
export function toPieces(
  tick: number,
  durationTicks: number,
  meter: Meter,
  kind: "note" | "rest",
): Piece[] {
  // alphaTab stretches a lone whole rest to any time signature, as engravers do.
  if (kind === "rest" && tick === 0 && durationTicks === meterTicks(meter))
    return [{ tick, durationTicks, value: 1, dotted: false }];

  const levels = accentLevels(meter);
  const pieces: Piece[] = [];
  const pending: [start: number, end: number][] = [[tick, tick + durationTicks]];
  for (let span = pending.pop(); span; span = pending.pop()) {
    const [start, end] = span;
    const single = SINGLE_VALUES.get(end - start);
    if (single && (kind === "note" || restReadsWell(start, end - start, single, meter))) {
      pieces.push({ tick: start, durationTicks: end - start, ...single });
    } else {
      const middle = splitPoint(start, end, levels);
      pending.push([middle, end], [start, middle]);
    }
  }
  return pieces;
}
