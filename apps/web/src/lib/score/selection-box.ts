import type { ArrangementId, SongAnalysis } from "@fretsight/schema";
import { beatAt, flipString } from "@fretsight/score";
import type { Selection } from "../edit/selection.ts";
import type { Box, ScorePick, ScoreView } from "./score-view.ts";

interface Picked {
  song: SongAnalysis;
  arrangement: ArrangementId;
  selection: Selection | null;
}

/** Where alphaTab counts the selected note or beat. The way back from a click. */
export function pickFor({ song, arrangement, selection }: Picked): ScorePick | null {
  if (!selection || selection.type === "chord") return null;
  const bars = song.arrangements.find((a) => a.id === arrangement)?.bars ?? [];
  for (const bar of bars) {
    for (const beat of bar.beats) {
      const note =
        selection.type === "note" ? beat.notes.find((n) => n.id === selection.noteId) : undefined;
      if (selection.type === "note" ? !note : beat.id !== selection.beatId) continue;
      // Rests between our beats count too in alphaTab, so its index is at least ours.
      for (let i = 0; i < 256; i++) {
        if (beatAt(song, arrangement, { bar: bar.index, beat: i })?.id === beat.id)
          return { bar: bar.index, beat: i, string: note ? flipString(note.string) : null };
      }
    }
  }
  return null;
}

export function boxFor(view: ScoreView, picked: Picked): Box | null {
  const pick = pickFor(picked);
  return pick && view.boxOf(pick);
}
