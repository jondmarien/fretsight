import type { ArrangementId, ChordEvent, SharedSong } from "@fretsight/schema";
import { NO_CHORD, toAlphaTex } from "@fretsight/score";
import { Fragment, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { shapeFor, shownSymbol, songChords } from "../../lib/chords.ts";
import { firstChangedBar } from "../../lib/score/first-change.ts";
import { saveScale, savedScale } from "../../lib/score/scale.ts";
import { ScoreView } from "../../lib/score/score-view.ts";
import { capoText } from "../../lib/tuning.ts";
import { useLatest } from "../../lib/use-latest.ts";
import { useTitle } from "../../lib/use-title.ts";
import { BrandMark } from "../ui/brand-mark.tsx";
import { ChordDiagram } from "../ui/chord-diagram.tsx";
import { ChordName } from "../ui/chord-name.tsx";
import { Problem } from "../ui/screens.tsx";
import { ThemeButton } from "../ui/theme-button.tsx";
import { ArrangementPicker, ScalePicker, type SimpleStyle } from "../workspace/view-bar.tsx";

/** Chords and tab for someone without an account. Nothing here can be played or changed. */
export function SharedSongPage({ song }: { song: SharedSong }) {
  useTitle(song.title);
  const [arrangement, setArrangement] = useState<ArrangementId>("original");
  const [simple, setSimple] = useState<SimpleStyle>("simple-picking");
  const [scale, setScale] = useState(savedScale);
  const [problem, setProblem] = useState<string | null>(null);
  const view = useRef<ScoreView | null>(null);
  const facts = [
    song.key ? `${song.key.tonic} ${song.key.mode}` : null,
    `${Math.round(song.tempoBpm)} BPM`,
    song.tuning.name,
    capoText(song.capo),
  ].filter(Boolean);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-12 sm:px-6" data-testid="shared-song">
      <header className="flex items-center justify-between gap-4 py-3">
        <span className="flex items-center gap-2.5 font-bold">
          <BrandMark size={24} />
          Fretsight
        </span>
        <ThemeButton />
      </header>
      <div className="mt-4 mb-8 grid gap-1">
        <h1 className="text-3xl" data-testid="song-title">
          {song.title}
        </h1>
        <p className="text-soft">
          {song.artist ? `${song.artist}, ` : ""}
          {facts.map((fact, i) => (
            <Fragment key={fact}>
              {i > 0 ? ", " : ""}
              <span className="whitespace-nowrap">{fact}</span>
            </Fragment>
          ))}
        </p>
      </div>

      <ShapeRow song={song} />

      <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-3">
        <ArrangementPicker
          value={arrangement}
          simple={simple}
          onChange={(id) => {
            setArrangement(id);
            if (id !== "original") setSimple(id);
          }}
        />
        <div className="flex items-center gap-3">
          <ScalePicker
            scale={scale}
            onChange={(next) => {
              setScale(next);
              saveScale(next);
            }}
          />
          <button
            type="button"
            className="btn"
            data-testid="shared-print"
            onClick={() => {
              try {
                view.current?.print();
                setProblem(null);
              } catch {
                setProblem("The browser blocked the print window. Allow pop-ups and try again.");
              }
            }}
          >
            Print
          </button>
        </div>
      </div>
      {problem ? <Problem>{problem}</Problem> : null}
      <SharedScore song={song} arrangement={arrangement} scale={scale} view={view} />
    </main>
  );
}

/** Each chord of the song once, with how to hold it. */
function ShapeRow({ song }: { song: SharedSong }) {
  const chords = useMemo(
    () =>
      songChords(song)
        .filter((symbol) => symbol !== NO_CHORD)
        .map((symbol) => song.chords.find((c) => c.symbol === symbol))
        .filter((chord): chord is ChordEvent => chord !== undefined),
    [song],
  );
  if (chords.length === 0) return null;
  return (
    <ul className="shape-row" aria-label="Chords in this song" data-testid="shape-row">
      {chords.map((chord) => {
        const shape = shapeFor(song, chord);
        return (
          <li key={chord.id}>
            <ChordName symbol={shownSymbol(song, chord.symbol)} />
            {shape ? <ChordDiagram shape={shape} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

interface SharedScoreProps {
  song: SharedSong;
  arrangement: ArrangementId;
  scale: number;
  view: RefObject<ScoreView | null>;
}

function SharedScore({ song, arrangement, scale, view }: SharedScoreProps) {
  const sheet = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ song: SharedSong; arrangement: ArrangementId } | null>(null);
  const [failed, setFailed] = useState(false);
  const latestScale = useLatest(scale);

  useEffect(() => {
    if (!sheet.current) return;
    const created = new ScoreView(sheet.current, {
      clock: null,
      scrollElement: document.documentElement,
      scale: latestScale.current,
      onError: () => setFailed(true),
    });
    view.current = created;
    drawn.current = null;
    return () => {
      view.current = null;
      created.destroy();
    };
  }, [view, latestScale]);

  useEffect(() => {
    const before = drawn.current;
    const from =
      before?.arrangement === arrangement ? firstChangedBar(before.song, song, arrangement) : 0;
    drawn.current = { song, arrangement };
    if (from !== null) view.current?.show(toAlphaTex(song, [arrangement]), [], from);
  }, [song, arrangement, view]);
  useEffect(() => view.current?.setScale(scale), [scale, view]);

  return (
    <div className="paper paper-flat">
      {failed ? <Problem>The tab could not be drawn. Reload the page to try again.</Problem> : null}
      <div ref={sheet} data-testid="score-sheet" />
    </div>
  );
}
