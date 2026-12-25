import { type Bar, barTicks, type ChordEvent, type Section } from "@fretsight/schema";
import { timeOf } from "@fretsight/score";
import { type CSSProperties, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { chordTrack, spanIndexAt } from "../../lib/chord-track.ts";
import { shownSymbol, symbolWidth } from "../../lib/chords.ts";
import { shapeToHold } from "../../lib/own-shapes.ts";
import type { BarRange } from "../../lib/player/loop.ts";
import { barIndexAt } from "../../lib/player/timeline.ts";
import { useNow } from "../../lib/player/use-player.ts";
import { savedFlag, saveFlag } from "../../lib/saved-flag.ts";
import { useStore } from "../../lib/use-store.ts";
import { ChordDiagram } from "../ui/chord-diagram.tsx";
import { ChordName } from "../ui/chord-name.tsx";
import { LoopIcon } from "../ui/icons.tsx";
import { useWorkspace } from "./context.ts";

const SHAPES_KEY = "fretsight-chord-shapes";

const inRange = (range: BarRange | null, bar: number): boolean =>
  range !== null && bar >= range.startBar && bar < range.endBar;

const sameRange = (range: BarRange | null, section: Section): boolean =>
  range !== null && range.startBar === section.startBar && range.endBar === section.endBar;

/** The whole song as a chord chart, four bars to a line, following the recording. */
export function ChordChart({ onShapes }: { onShapes: () => void }) {
  const { player, shown: song, timeline, editing, selection, select, ownShapes } = useWorkspace();
  const loop = useStore(player.state, (state) => state.loop);
  const spans = useMemo(() => chordTrack(song), [song]);
  const chordsByBar = useMemo(() => Map.groupBy(song.chords, (chord) => chord.bar), [song.chords]);
  const activeBar = useNow(player, (ms) => barIndexAt(timeline.bars, ms));
  const activeChord = useNow(player, (ms) => spans[spanIndexAt(spans, ms)]?.chord.id ?? null);
  const container = useRef<HTMLDivElement>(null);
  const [withShapes, setWithShapes] = useState(() => savedFlag(SHAPES_KEY));
  const shapes = useMemo(
    () =>
      withShapes
        ? new Map(song.chords.map((chord) => [chord.id, shapeToHold(song, ownShapes, chord)]))
        : null,
    [withShapes, song, ownShapes],
  );

  useEffect(() => {
    // Only this list scrolls, never the page, and only when the bar is out of sight.
    const bar = container.current?.querySelector(`[data-bar="${activeBar}"]`);
    if (player.state.get().playing) bar?.scrollIntoView({ block: "nearest" });
    // Diagrams make every bar higher, which moves the current one out of sight.
  }, [activeBar, player, withShapes]);

  const onChord = useCallback(
    (chord: ChordEvent) => {
      if (editing) select({ type: "chord", chordId: chord.id });
      else player.seek(timeOf(song, chord.bar, chord.tick));
    },
    [editing, player, select, song],
  );
  const onBar = useCallback((bar: number) => player.seek(timeOf(song, bar, 0)), [player, song]);

  return (
    <div
      className="chart"
      data-testid="chord-chart"
      data-editing={editing || undefined}
      data-shapes={withShapes || undefined}
    >
      <div className="chart-shapes">
        <button
          type="button"
          className="btn"
          aria-pressed={withShapes}
          onClick={() => {
            setWithShapes(!withShapes);
            saveFlag(SHAPES_KEY, !withShapes);
          }}
          data-testid="chord-shapes"
        >
          Finger placements
        </button>
        <button type="button" className="btn" onClick={onShapes} data-testid="other-shapes">
          Other shapes
        </button>
      </div>
      <div ref={container} className="chart-scroll">
        {sectionsOf(song.sections, song.bars.length).map((section) => {
          const looping = sameRange(loop, section);
          return (
            <section key={section.id} aria-label={section.name}>
              <header className="chart-section">
                <h3>{section.name}</h3>
                <button
                  type="button"
                  className="chart-loop"
                  aria-pressed={looping}
                  aria-label={`Loop ${section.name}`}
                  title={`Loop ${section.name}`}
                  data-testid="loop-section"
                  onClick={() =>
                    player.setLoop(
                      looping ? null : { startBar: section.startBar, endBar: section.endBar },
                    )
                  }
                >
                  <LoopIcon size={18} />
                </button>
              </header>
              <ol className="chart-bars">
                {song.bars.slice(section.startBar, section.endBar).map((bar) => (
                  <BarCell
                    key={bar.index}
                    bar={bar}
                    capo={song.capo}
                    chords={chordsByBar.get(bar.index)}
                    shapes={shapes}
                    active={bar.index === activeBar}
                    activeChord={bar.index === activeBar ? activeChord : null}
                    looped={inRange(loop, bar.index)}
                    selectedChord={selection?.type === "chord" ? selection.chordId : null}
                    onChord={onChord}
                    onBar={onBar}
                  />
                ))}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Bars outside every section still have to be reachable. */
function sectionsOf(sections: readonly Section[], barCount: number): Section[] {
  const result: Section[] = [];
  let next = 0;
  const fill = (until: number): void => {
    if (until > next)
      result.push({
        id: `gap-${next}`,
        name: `From bar ${next + 1}`,
        startBar: next,
        endBar: until,
      });
  };
  for (const section of [...sections].sort((a, b) => a.startBar - b.startBar)) {
    if (section.startBar < next) continue;
    fill(section.startBar);
    result.push(section);
    next = section.endBar;
  }
  fill(barCount);
  return result;
}

interface BarCellProps {
  bar: Bar;
  capo: number;
  chords: ChordEvent[] | undefined;
  /** By chord id. Null while only the names are shown. */
  shapes: ReadonlyMap<string, ReturnType<typeof shapeToHold>> | null;
  active: boolean;
  activeChord: string | null;
  looped: boolean;
  selectedChord: string | null;
  onChord: (chord: ChordEvent) => void;
  onBar: (bar: number) => void;
}

const BarCell = memo(function BarCell(props: BarCellProps) {
  const { bar, capo, chords, shapes, active, activeChord, looped, selectedChord } = props;
  const { onChord, onBar } = props;
  const drawn = (chord: ChordEvent) => {
    const { shape, own } = shapes?.get(chord.id) ?? {};
    return shape ? (
      <>
        <ChordDiagram shape={shape} className="chart-diagram" />
        {own ? <span className="own-shape">Your shape</span> : null}
      </>
    ) : null;
  };
  return (
    <li
      className="chart-bar"
      data-bar={bar.index}
      data-active={active || undefined}
      data-looped={looped || undefined}
      aria-current={active ? "true" : undefined}
    >
      {chords ? (
        chords.map((chord) => (
          <button
            key={chord.id}
            type="button"
            className="chart-chord"
            data-testid="chart-chord"
            data-chord-id={chord.id}
            data-active={chord.id === activeChord || undefined}
            data-selected={chord.id === selectedChord || undefined}
            data-edited={chord.edited || undefined}
            style={
              {
                "--beats": chord.durationTicks / barTicks(bar),
                "--width": symbolWidth(shownSymbol({ capo }, chord.symbol)).toFixed(2),
              } as CSSProperties
            }
            onClick={() => onChord(chord)}
          >
            <ChordName symbol={shownSymbol({ capo }, chord.symbol)} />
            {drawn(chord)}
          </button>
        ))
      ) : (
        <button
          type="button"
          className="chart-chord chart-silent"
          aria-label={`Bar ${bar.index + 1}, no chord`}
          onClick={() => onBar(bar.index)}
        >
          <span aria-hidden="true">{bar.filler ? "\u2013" : "\u00b7"}</span>
        </button>
      )}
    </li>
  );
});
