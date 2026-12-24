import type { Section } from "@fretsight/schema";
import type { BarRange } from "../player/loop.ts";

/** What a question is about. `range` null = the whole song. */
export interface CoachScope {
  id: string;
  label: string;
  range: BarRange | null;
}

/** People count bars from 1 and mean the last one too. */
export function barsText({ startBar, endBar }: BarRange): string {
  return endBar - startBar === 1 ? `bar ${endBar}` : `bars ${startBar + 1} to ${endBar}`;
}

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const WHOLE_SONG: CoachScope = { id: "song", label: "Whole song", range: null };

interface ScopeSource {
  sections: readonly Section[];
  /** The bar of the note or chord that was selected when the coach was opened. */
  picked: BarRange | null;
  loop: BarRange | null;
  /** The bar being played or stood on. */
  currentBar: number;
}

/** Everything a question can be about. The first one is what the player most likely means. */
export function scopeChoices({ sections, picked, loop, currentBar }: ScopeSource): CoachScope[] {
  const here = { startBar: currentBar, endBar: currentBar + 1 };
  return [
    ...(picked ? [{ id: "picked", label: `Selected: ${barsText(picked)}`, range: picked }] : []),
    ...(loop ? [{ id: "loop", label: `Loop: ${barsText(loop)}`, range: loop }] : []),
    WHOLE_SONG,
    { id: "here", label: `This bar (${currentBar + 1})`, range: here },
    ...sections.map(({ id, name, startBar, endBar }) => ({
      id: `section-${id}`,
      label: name,
      range: { startBar, endBar },
    })),
  ];
}
