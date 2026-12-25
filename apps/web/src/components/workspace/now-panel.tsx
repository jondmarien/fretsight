import type { ChordEvent } from "@fretsight/schema";
import { type CSSProperties, useMemo } from "react";
import {
  beatsUntil,
  chordTrack,
  lastChangeBefore,
  nextChangeAfter,
  spanIndexAt,
} from "../../lib/chord-track.ts";
import { shownSymbol, symbolWidth } from "../../lib/chords.ts";
import { shapeToHold } from "../../lib/own-shapes.ts";
import { useNow } from "../../lib/player/use-player.ts";
import { useStore } from "../../lib/use-store.ts";
import { ChordDiagram } from "../ui/chord-diagram.tsx";
import { ChordName } from "../ui/chord-name.tsx";
import { useWorkspace } from "./context.ts";

/** The chord to hold, large enough to read past a guitar, between the last one and the next one. */
export function NowPanel() {
  const { player, shown, timeline } = useWorkspace();
  const spans = useMemo(() => chordTrack(shown), [shown]);
  const counting = useStore(player.state, (state) => state.counting);
  const nowIndex = useNow(player, (ms) => spanIndexAt(spans, ms));
  const nextIndex = useNow(player, (ms) => nextChangeAfter(spans, ms));
  const lastIndex = useNow(player, (ms) => lastChangeBefore(spans, ms));
  const next = spans[nextIndex];
  const last = spans[lastIndex];
  const beatsLeft = useNow(player, (ms) =>
    next ? beatsUntil(timeline.beats, ms, next.startMs) : 0,
  );
  const now = spans[nowIndex]?.chord ?? null;

  return (
    <section className="now-panel" aria-label="Chords before, now and next" data-testid="now-panel">
      <div className="now-last" data-testid="last-chord">
        {last ? (
          <>
            <p className="now-next-when">Before</p>
            <Chord chord={last.chord} />
          </>
        ) : null}
      </div>
      <div className="now-current" data-active={now !== null || undefined} data-testid="now-chord">
        {counting !== null ? (
          <span className="now-count" data-testid="count-in-beat">
            {counting}
          </span>
        ) : now ? (
          <Chord chord={now} />
        ) : (
          <span className="now-empty">
            {spans.length === 0 ? "No chords found" : nextIndex === 0 ? "Get ready" : "No chord"}
          </span>
        )}
      </div>
      <div className="now-next" data-testid="next-chord">
        {next ? (
          <>
            <p className="now-next-when">
              Next in <span className="tabular-nums">{beatsLeft}</span>
            </p>
            <Chord chord={next.chord} />
          </>
        ) : spans.length > 0 ? (
          <p className="now-next-when">{now ? "Last chord" : "The end"}</p>
        ) : null}
      </div>
    </section>
  );
}

function Chord({ chord }: { chord: ChordEvent }) {
  const { shown, ownShapes } = useWorkspace();
  const { shape, own } = shapeToHold(shown, ownShapes, chord);
  const symbol = shownSymbol(shown, chord.symbol);
  return (
    <>
      <span
        className="now-name"
        style={{ "--width": symbolWidth(symbol).toFixed(2) } as CSSProperties}
      >
        <ChordName symbol={symbol} />
      </span>
      {shape && own ? (
        <span className="now-shape" title="Chosen by you. The song uses another shape.">
          <ChordDiagram shape={shape} className="now-diagram" />
          <span className="own-shape">Your shape</span>
        </span>
      ) : shape ? (
        <ChordDiagram shape={shape} className="now-diagram" />
      ) : null}
    </>
  );
}
