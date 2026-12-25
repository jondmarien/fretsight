import type { ChordEvent } from "@fretsight/schema";
import { voicings } from "@fretsight/score";
import { useMemo, useState } from "react";
import { shapeFor, shownSymbol, songChords, spokenShape } from "../../lib/chords.ts";
import { shapeToHold } from "../../lib/own-shapes.ts";
import { ChordDiagram } from "../ui/chord-diagram.tsx";
import { ChordName } from "../ui/chord-name.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { useWorkspace } from "./context.ts";

type Shape = NonNullable<ChordEvent["shape"]>;

const placeOf = (shape: Shape): string => {
  const pressed = shape.filter((fret): fret is number => fret !== null && fret > 0);
  return shape.includes(0) ? "With open strings" : `From fret ${Math.min(...pressed)}`;
};

/** Every way to hold the chords of this song. Choosing one changes the diagrams, never the song. */
export function ShapesDialog({ onClose }: { onClose: () => void }) {
  const { shown: song, ownShapes, setOwnShape } = useWorkspace();
  const symbols = useMemo(
    () =>
      songChords(song).filter((symbol) =>
        song.chords.some((c) => c.symbol === symbol && shapeFor(song, c)),
      ),
    [song],
  );
  const [picked, setPicked] = useState(symbols[0]);
  const chord = song.chords.find(({ symbol }) => symbol === picked);
  const ofSong = chord ? shapeFor(song, chord) : null;
  const others = useMemo(() => {
    const known = ofSong && spokenShape(ofSong);
    return picked
      ? voicings(picked, song.tuning, song.capo).filter((shape) => spokenShape(shape) !== known)
      : [];
  }, [picked, ofSong, song.tuning, song.capo]);

  const held = chord ? shapeToHold(song, ownShapes, chord) : null;
  const isHeld = (shape: Shape): boolean =>
    held?.own === true && held.shape !== null && spokenShape(held.shape) === spokenShape(shape);
  return (
    <Dialog title="Other shapes" onClose={onClose} side="right" testId="shapes-dialog">
      {!chord || !ofSong ? (
        <p className="text-soft">This song has no chords with a diagram.</p>
      ) : (
        <div className="grid gap-6">
          <div className="shape-chords" role="group" aria-label="Chord">
            {symbols.map((symbol) => (
              <button
                key={symbol}
                type="button"
                className="btn"
                aria-pressed={symbol === picked}
                onClick={() => setPicked(symbol)}
                data-testid="shape-chord"
              >
                <ChordName symbol={shownSymbol(song, symbol)} />
              </button>
            ))}
          </div>
          <section className="grid gap-2">
            <h3 className="font-semibold">In this song</h3>
            <div className="shape-list">
              <ShapeCard
                shape={ofSong}
                chosen={!held?.own}
                onChoose={() => setOwnShape(chord.symbol, null)}
              />
            </div>
          </section>
          <section className="grid gap-2">
            <h3 className="font-semibold">Not in this song, but the same chord</h3>
            <p className="text-sm text-soft">
              Use one if it is easier for you. It can sound higher or lower than the recording. Your
              diagrams change for the whole song, on this device. The tab keeps its own notes.
            </p>
            <div className="shape-list">
              {others.map((shape) => (
                <ShapeCard
                  key={spokenShape(shape)}
                  shape={shape}
                  chosen={isHeld(shape)}
                  onChoose={() => setOwnShape(chord.symbol, shape)}
                />
              ))}
            </div>
            {others.length === 0 ? <p className="text-soft">No other shape found.</p> : null}
          </section>
        </div>
      )}
    </Dialog>
  );
}

interface ShapeCardProps {
  shape: Shape;
  chosen: boolean;
  onChoose: () => void;
}

function ShapeCard({ shape, chosen, onChoose }: ShapeCardProps) {
  return (
    <button
      type="button"
      className="btn shape-card"
      aria-pressed={chosen}
      onClick={onChoose}
      data-testid="shape-card"
    >
      <ChordDiagram shape={shape} />
      <span>{placeOf(shape)}</span>
    </button>
  );
}
