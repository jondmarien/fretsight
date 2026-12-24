import {
  type Bar,
  barTicks,
  GRID_TICKS,
  MAX_FRET,
  type PickingFinger,
  PickingFingerSchema,
  type TabBar,
  type TabBeat,
  type Technique,
  TechniqueSchema,
} from "@fretsight/schema";

// The one-line-per-bar tab that Astra reads and writes. Time is in sixteenths from the start of the bar:
// `0+2 6:3p 1:0a/hammer` is string 6 fret 3 with the thumb and string 1 open, hammered, for an eighth.

export const sixteenths = (ticks: number): string =>
  String(Number((ticks / GRID_TICKS).toFixed(2)));

export const barLength = (bar: Bar): number => barTicks(bar) / GRID_TICKS;

const beatText = ({ tick, durationTicks, strum, notes }: TabBeat): string =>
  [
    `${sixteenths(tick)}+${sixteenths(durationTicks)}`,
    ...(strum ? [strum] : []),
    ...notes
      .toSorted((a, b) => b.string - a.string)
      .map(
        ({ string, fret, finger, technique }) =>
          `${string}:${fret}${finger ?? ""}${technique ? `/${technique}` : ""}`,
      ),
  ].join(" ");

/** Rests are left out: a gap says the same. */
export const barText = (bar: TabBar): string =>
  bar.beats
    .filter((beat) => beat.notes.length > 0)
    .map(beatText)
    .join(" | ") || "rest";

export interface DraftNote {
  string: number;
  fret: number;
  finger: PickingFinger | null;
  technique: Technique | null;
}
export interface DraftBeat {
  tick: number;
  durationTicks: number;
  strum: "down" | "up" | null;
  notes: DraftNote[];
}

/** Half a sixteenth. Anything finer is unplayable, and the score could not show it as it is. */
const FINEST_TICKS = GRID_TICKS / 2;
/** Left-hand techniques that need a finger on the string. */
const NEEDS_FRET: ReadonlySet<Technique> = new Set(["hammer", "slide", "bend"]);

const TIME = /^(\d{1,3}(?:\.\d{1,2})?)\+(\d{1,3}(?:\.\d{1,2})?)$/;
const NOTE = /^([1-6]):(\d{1,2})([pima])?(?:\/([a-z]+))?$/;

/** A message for Astra when the text is not valid notation. */
export function parseBeat(text: string): DraftBeat | string {
  const wrong = `${JSON.stringify(text.slice(0, 60))} is not valid notation`;
  const [time = "", ...words] = text.trim().split(/\s+/);
  const [, start, length] = TIME.exec(time) ?? [];
  if (start === undefined || length === undefined) return wrong;
  const strum = words[0] === "down" || words[0] === "up" ? words[0] : null;

  const notes: DraftNote[] = [];
  for (const word of strum ? words.slice(1) : words) {
    const [, string, fret, finger, technique] = NOTE.exec(word) ?? [];
    const how = TechniqueSchema.nullable().safeParse(technique ?? null);
    if (string === undefined || fret === undefined || !how.success) return wrong;
    if (Number(fret) > MAX_FRET) return `fret ${fret} is past the last fret, ${MAX_FRET}`;
    if (notes.some((note) => note.string === Number(string)))
      return `${JSON.stringify(text.slice(0, 60))} has two notes on string ${string}`;
    if (how.data && NEEDS_FRET.has(how.data) && Number(fret) === 0)
      return `an open string cannot be played as "${how.data}"`;
    notes.push({
      string: Number(string),
      fret: Number(fret),
      finger: PickingFingerSchema.nullable().parse(finger ?? null),
      technique: how.data,
    });
  }
  const tick = Math.round(Number(start) * GRID_TICKS);
  const durationTicks = Math.round(Number(length) * GRID_TICKS);
  if (durationTicks < 1) return wrong;
  if (tick % FINEST_TICKS !== 0 || durationTicks % FINEST_TICKS !== 0)
    return `${JSON.stringify(time)} is finer than half a sixteenth`;
  return {
    tick,
    durationTicks,
    strum: notes.length > 0 ? strum : null,
    notes,
  };
}
