import type { ArrangementId, SongAnalysis, SharedSong } from "@fretsight/schema";

type Drawn = Pick<
  SongAnalysis | SharedSong,
  "title" | "artist" | "tuning" | "capo" | "tempoBpm" | "sections" | "chords" | "arrangements"
>;

/**
 * The first bar that looks different, so that the bars before it can be kept. Null = nothing drawn
 * has changed, 0 = draw everything. Edits keep references to whatever they leave alone.
 */
export function firstChangedBar(before: Drawn, after: Drawn, id: ArrangementId): number | null {
  if (
    before.title !== after.title ||
    before.artist !== after.artist ||
    before.capo !== after.capo ||
    before.tempoBpm !== after.tempoBpm ||
    before.tuning !== after.tuning
  )
    return 0;

  const changed: number[] = [];
  const old = before.arrangements.find((a) => a.id === id);
  const now = after.arrangements.find((a) => a.id === id);
  if (old?.bars.length !== now?.bars.length) return 0;
  if (old !== now) {
    const bar = now?.bars.findIndex((b, i) => b !== old?.bars[i]) ?? -1;
    if (bar >= 0) changed.push(bar);
  }
  // A new chord can bring a new diagram, and those are drawn above the first line.
  if (before.chords !== after.chords) return 0;
  if (before.sections !== after.sections) {
    const section = after.sections.find((s, i) => s !== before.sections[i]);
    changed.push(section?.startBar ?? 0);
  }
  return changed.length > 0 ? Math.min(...changed) : null;
}

/**
 * What to tell alphaTab. Given any bar, even the first, it keeps the lines above the music, and those
 * name the tuning and the capo.
 */
export const renderHints = (
  firstChangedBar: number,
): { reuseViewport: true; firstChangedMasterBar?: number } => ({
  reuseViewport: true,
  ...(firstChangedBar > 0 && { firstChangedMasterBar: firstChangedBar }),
});
