import type { ChordEvent, Tuning } from "@fretsight/schema";
import { chordTones, shapeMatches } from "./chord-tones.ts";

/** String 1 first, frets counted from the capo. Null = not played. */
type Shape = NonNullable<ChordEvent["shape"]>;

const HIGHEST_POSITION = 9;
/** One finger per fret, so a shape covers at most four of them. */
const REACH = 4;
const FINGERS = 4;
const PER_POSITION = 2;
/** Above this a shape is a curiosity. A full barre chord is about 5. */
const HARDEST = 5.2;
const STANDARD = [64, 59, 55, 50, 45, 40];

/**
 * What every chord book teaches, string 6 first and as if it started at the first fret. Players know
 * these at sight, so they come before a stranger shape that is a little less work.
 */
const TAUGHT = new Set(
  "133211 133111 x13331 x13321 131211 131111 x13131 x13121 x13231"
    .split(" ")
    .concat(
      "320003 x32010 xx0232 x02220 022100 x02210 022000 xx0231 320001 x32310 xx0212 x02020 020100".split(
        " ",
      ),
      "x21202 x02010 020000 xx0211 x32000 320002 xx0222 x02120 021100 x02230 022200 x02200 x32030 x20202 x20201".split(
        " ",
      ),
    ),
);

/** Fingers and the strings under a flat index finger, or null when a hand cannot hold it. */
function grip(shape: Shape): { fingers: number; barre: number } | null {
  const pressed = shape.filter((fret): fret is number => fret !== null && fret > 0);
  if (pressed.length === 0) return { fingers: 0, barre: 0 };
  const lowest = Math.min(...pressed);
  const first = shape.indexOf(lowest);
  const last = shape.lastIndexOf(lowest);
  // An open string under the flat finger would be silenced.
  const span = shape.slice(first, last).includes(0) ? 0 : last - first + 1;
  if (pressed.length <= FINGERS && span < 3) return { fingers: pressed.length, barre: 0 };
  const fingers = pressed.filter((fret) => fret !== lowest).length + 1;
  return span > 0 && fingers <= FINGERS ? { fingers, barre: span } : null;
}

/** How much a player would rather avoid a shape. The worker weighs them the same way. */
function effort(shape: Shape, position: number, tuning: Tuning): number | null {
  const played = shape.flatMap((fret, i) => (fret === null ? [] : [i]));
  const [high = 0, low = 0] = [played[0], played.at(-1)];
  // Strumming past a silent string in the middle, or past two on top, is a craft of its own.
  const gaps = low - high + 1 !== played.length || high > 1;
  const held = grip(shape);
  if (played.length < 3 || gaps || !held) return null;

  const open = shape.filter((fret) => fret === 0).length;
  const highest = Math.max(...shape.map((fret) => fret ?? 0));
  const offsets = new Set(played.map((i) => (tuning.strings[i] ?? 0) - (STANDARD[i] ?? 0)));
  const shift = open > 0 ? 0 : position - 1;
  const written = shape.map((fret) => (fret === null ? "x" : fret - shift)).reverse();
  return (
    held.fingers * 0.45 +
    (held.barre >= 4 ? 2.2 : held.barre > 0 ? 0.9 : 0) +
    (highest - position === REACH - 1 ? 0.8 : 0) +
    (held.fingers === FINGERS ? 0.4 : 0) +
    open * (position > 3 ? 1.2 : -0.3) +
    (played.length === 3 ? 1.2 : 0) +
    (5 - low) * 0.25 +
    high * 1.1 -
    // In another tuning the same frets are another chord, unless all strings moved together.
    (offsets.size === 1 && TAUGHT.has(written.join("")) ? 4 : 0)
  );
}

/** Every shape within reach of one position that has this position as its lowest fret. */
function* shapesAt(position: number, symbol: string, tuning: Tuning, capo: number) {
  const allowed = chordTones(symbol)?.allowed;
  if (!allowed) return;
  const choices = tuning.strings.map((string) => [
    null,
    ...[0, ...Array.from({ length: REACH }, (_, i) => position + i)].filter((fret) =>
      allowed.has((string + capo + fret) % 12),
    ),
  ]);
  const shape: Shape = [];
  function* fill(): Generator<Shape> {
    const options = choices[shape.length];
    if (!options) {
      const pressed = shape.filter((fret) => fret);
      const here = pressed.length === 0 ? position === 1 : pressed.includes(position);
      if (here && shapeMatches(shape, symbol, tuning, capo)) yield [...shape];
      return;
    }
    for (const fret of options) {
      shape.push(fret);
      yield* fill();
      shape.pop();
    }
  }
  yield* fill();
}

/** The best shapes of every position, from the nut up the neck. */
function ranked(symbol: string, tuning: Tuning, capo: number): { shape: Shape; cost: number }[] {
  return Array.from({ length: HIGHEST_POSITION }, (_, i) => i + 1).flatMap((position) =>
    [...shapesAt(position, symbol, tuning, capo)]
      .flatMap((shape) => {
        const cost = effort(shape, position, tuning);
        return cost === null || cost > HARDEST ? [] : [{ shape, cost: cost + position * 0.4 }];
      })
      .sort((a, b) => a.cost - b.cost)
      .slice(0, PER_POSITION),
  );
}

/** Ways to hold a sounding chord, from the nut up the neck. */
export const voicings = (symbol: string, tuning: Tuning, capo: number): Shape[] =>
  ranked(symbol, tuning, capo).map(({ shape }) => shape);

/** Asked for every chord of a chart at once, and finding one takes a few milliseconds. */
const usual = new Map<string, Shape | null>();

/** The way most players would hold it, or null when there is none. */
export function usualVoicing(symbol: string, tuning: Tuning, capo: number): Shape | null {
  const key = `${symbol} ${tuning.strings.join()} ${capo}`;
  const known = usual.get(key);
  if (known !== undefined) return known;
  const best = ranked(symbol, tuning, capo).sort((a, b) => a.cost - b.cost)[0]?.shape ?? null;
  usual.set(key, best);
  return best;
}
