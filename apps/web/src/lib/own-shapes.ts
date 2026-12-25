import { type ChordEvent, ChordShapeSchema, type SongAnalysis } from "@fretsight/schema";
import { shapeMatches, voicings } from "@fretsight/score";
import { useCallback, useRef, useState } from "react";
import { z } from "zod";
import { shapeFor, spokenShape } from "./chords.ts";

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
  // Not read back from storage, which may be blocked and then forgets every earlier choice.
  const latest = useRef(ownShapes);
  const setOwnShape = useCallback(
    (symbol: string, shape: Shape | null) => {
      const { [symbol]: _, ...others } = latest.current;
      const next = shape ? { ...others, [symbol]: shape } : others;
      latest.current = next;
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
  const ofSong = shapeFor(song, chord);
  const mine = own[chord.symbol];
  const differs =
    mine !== undefined &&
    shapeMatches(mine, chord.symbol, song.tuning, song.capo) &&
    (!ofSong || spokenShape(mine) !== spokenShape(ofSong));
  return differs ? { shape: mine, own: true } : { shape: ofSong, own: false };
}

/** Everything there is to choose from, besides the shape of the song. */
export function otherShapes(
  song: Pick<SongAnalysis, "chords" | "capo" | "tuning">,
  own: OwnShapes,
  chord: ChordEvent,
): Shape[] {
  const held = shapeToHold(song, own, chord);
  const found = voicings(chord.symbol, song.tuning, song.capo);
  // In a new tuning, a shape chosen earlier can still be right without being among the best ones.
  const all = held.own && held.shape ? [held.shape, ...found] : found;
  const shapes = new Map(all.map((shape) => [spokenShape(shape), shape]));
  const ofSong = shapeFor(song, chord);
  if (ofSong) shapes.delete(spokenShape(ofSong));
  return [...shapes.values()].sort((a, b) => lowestFret(a) - lowestFret(b));
}

/** 0 when no string is pressed. */
const lowestFret = (shape: Shape): number => {
  const pressed = shape.filter((fret): fret is number => fret !== null && fret > 0);
  return pressed.length > 0 ? Math.min(...pressed) : 0;
};
