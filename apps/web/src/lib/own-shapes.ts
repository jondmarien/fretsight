import { type ChordEvent, ChordShapeSchema, type SongAnalysis } from "@fretsight/schema";
import { shapeMatches } from "@fretsight/score";
import { useCallback, useState } from "react";
import { z } from "zod";
import { shapeFor } from "./chords.ts";

type Shape = NonNullable<ChordEvent["shape"]>;
/** By the sounding chord, for the whole song. */
export type OwnShapes = Readonly<Record<string, Shape>>;

const SavedSchema = z.record(z.string(), ChordShapeSchema);
const keyOf = (songId: string): string => `fretsight-shapes-${songId}`;

function load(songId: string): OwnShapes {
  try {
    return SavedSchema.parse(JSON.parse(localStorage.getItem(keyOf(songId)) ?? "{}"));
  } catch {
    return {};
  }
}

/**
 * Shapes someone would rather hold than the ones of the song. The song itself stays as it is.
 * shortcut: kept in this browser only, move them to the server when people want them on every device.
 */
export function useOwnShapes(songId: string) {
  const [ownShapes, setOwnShapes] = useState(() => load(songId));
  const setOwnShape = useCallback(
    (symbol: string, shape: Shape | null) => {
      const { [symbol]: _, ...others } = load(songId);
      const next = shape ? { ...others, [symbol]: shape } : others;
      setOwnShapes(next);
      try {
        localStorage.setItem(keyOf(songId), JSON.stringify(next));
      } catch {
        // Without storage they are only kept until the page closes.
      }
    },
    [songId],
  );
  return { ownShapes, setOwnShape };
}

/** What to draw for a chord. After a change of tuning or capo an own shape can be wrong, and is left out. */
export function shapeToHold(
  song: Pick<SongAnalysis, "chords" | "capo" | "tuning">,
  own: OwnShapes,
  chord: ChordEvent,
): { shape: ChordEvent["shape"]; own: boolean } {
  const mine = own[chord.symbol];
  return mine && shapeMatches(mine, chord.symbol, song.tuning, song.capo)
    ? { shape: mine, own: true }
    : { shape: shapeFor(song, chord), own: false };
}
