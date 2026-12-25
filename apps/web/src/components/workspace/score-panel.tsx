import type { ArrangementId, LyricLine } from "@fretsight/schema";
import { beatAt, noteAt, timeOf, toAlphaTex, toFlatSyncPoints } from "@fretsight/score";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { firstChangedBar } from "../../lib/score/first-change.ts";
import { barShareAt, fitLyrics, type LyricPiece, placeLyrics } from "../../lib/score/lyrics.ts";
import { type Box, type ScorePick, ScoreView } from "../../lib/score/score-view.ts";
import { boxFor } from "../../lib/score/selection-box.ts";
import { useLatest } from "../../lib/use-latest.ts";
import { useStore } from "../../lib/use-store.ts";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace, type Workspace } from "./context.ts";
import { LyricLayer } from "./lyric-layer.tsx";

interface ScorePanelProps {
  scale: number;
  /** Lets export and print reach the score that is on screen. */
  view: RefObject<ScoreView | null>;
  /** Empty for a tab without words. */
  lyrics: readonly LyricLine[];
}

/** The tab on its sheet of paper. alphaTab draws it; this keeps it in step with song and player. */
export function ScorePanel({ scale, view, lyrics }: ScorePanelProps) {
  const workspace = useWorkspace();
  const { player, shown: song, arrangement, editing, selection, preview } = workspace;
  const sheet = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ song: typeof song; arrangement: ArrangementId } | null>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [marks, setMarks] = useState<Box[]>([]);
  const [words, setWords] = useState<LyricPiece[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const latest = useLatest({ workspace, scale, lyrics });
  const playing = useStore(player.state, (state) => state.playing);
  const rate = useStore(player.state, (state) => state.rate);
  const jumps = useStore(player.state, (state) => state.jumps);

  useEffect(() => {
    if (!sheet.current || !scroller.current) return;
    const created = new ScoreView(sheet.current, {
      clock: {
        get positionMs() {
          return player.positionMs;
        },
        get durationMs() {
          return player.state.get().durationMs;
        },
      },
      scrollElement: scroller.current,
      scale: latest.current.scale,
      onPick: (pick) => onPick(latest.current.workspace, pick),
      onRendered: () => {
        setStatus("ready");
        setBox(boxFor(created, pickedIn(latest.current.workspace)));
        setMarks(marksFor(created, latest.current.workspace.preview));
        setWords(
          wordsFor(
            created,
            latest.current.lyrics,
            latest.current.workspace.shown,
            latest.current.scale,
          ),
        );
      },
      onError: () => setStatus("failed"),
    });
    view.current = created;
    drawn.current = null;
    return () => {
      view.current = null;
      created.destroy();
    };
  }, [player, view, latest]);

  const { bars, syncPoints: measured, syncOffsetMs } = song;
  const syncPoints = useMemo(
    () => toFlatSyncPoints({ bars, syncPoints: measured, syncOffsetMs }),
    [bars, measured, syncOffsetMs],
  );

  useEffect(() => {
    const before = drawn.current;
    const isEdit = before?.arrangement === arrangement;
    const from = isEdit ? firstChangedBar(before.song, song, arrangement) : 0;
    drawn.current = { song, arrangement };
    if (from === null) view.current?.setSyncPoints(syncPoints);
    // Written without the offset, so that nudging the sync can never look like new music.
    else
      view.current?.show(
        toAlphaTex({ ...song, syncOffsetMs: 0 }, [arrangement]),
        syncPoints,
        from,
        isEdit,
      );
  }, [player, song, arrangement, syncPoints, view]);

  useEffect(() => {
    // Without the offset, so that the music does not move about while somebody nudges the sync.
    const barOf = (ms: number) => barShareAt({ bars, syncOffsetMs: 0 }, ms)?.bar ?? null;
    view.current?.setLyrics(
      lyrics.length > 0 ? (widths, rowWidth) => fitLyrics(lyrics, barOf, widths, rowWidth) : null,
    );
  }, [lyrics, bars, player, view]);
  useEffect(() => {
    setWords(view.current ? wordsFor(view.current, lyrics, song, latest.current.scale) : []);
  }, [latest, lyrics, song, view]);

  useEffect(() => view.current?.setPlaying(playing), [player, playing, view]);
  useEffect(() => view.current?.setRate(rate), [player, rate, view]);
  useEffect(() => view.current?.setScale(scale), [scale, view]);
  useEffect(() => {
    if (!playing) view.current?.sync();
  }, [jumps, playing, view]);
  useEffect(() => {
    setBox(view.current ? boxFor(view.current, pickedIn(latest.current.workspace)) : null);
  }, [selection, song, arrangement, latest, view]);

  // Stepping from note to note soon leaves the part that is on screen.
  const isMarked = box !== null;
  useEffect(() => {
    if (isMarked && selection) marker.current?.scrollIntoView({ block: "nearest" });
  }, [selection, isMarked]);

  const change = preview?.change ?? null;
  useEffect(() => {
    setMarks(view.current ? marksFor(view.current, latest.current.workspace.preview) : []);
  }, [change, latest, view]);

  // Once per proposal: while it plays, the cursor decides what is in sight.
  const firstMark = useRef<HTMLSpanElement>(null);
  const isPreviewDrawn = marks.length > 0;
  useEffect(() => {
    if (isPreviewDrawn && !player.state.get().playing)
      firstMark.current?.scrollIntoView({ block: "nearest" });
  }, [change, isPreviewDrawn, player]);

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region has to be reachable by keyboard
    <div
      ref={scroller}
      className="paper-scroll"
      tabIndex={0}
      role="region"
      aria-label="Tab"
      data-testid="score"
    >
      <div
        className="paper"
        data-editing={editing || undefined}
        data-status={status}
        data-preview={preview?.side}
      >
        <div className="paper-sheet">
          <div ref={sheet} data-testid="score-sheet" />
          {words.length > 0 ? <LyricLayer lines={lyrics} pieces={words} scale={scale} /> : null}
          {marks.map((mark, i) => (
            <span
              key={`${mark.x} ${mark.y}`}
              ref={i === 0 ? firstMark : null}
              className="paper-change"
              data-testid="score-change"
              style={{ left: mark.x, top: mark.y, width: mark.width, height: mark.height }}
            />
          ))}
          {box ? (
            <span
              ref={marker}
              className="paper-selection"
              data-testid="score-selection"
              style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
            />
          ) : null}
        </div>
        {status === "loading" ? <PaperSkeleton /> : null}
        {status === "failed" ? (
          <div className="p-6">
            <Problem>The tab could not be drawn. Reload the page to try again.</Problem>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const pickedIn = ({ shown, arrangement, selection }: Workspace) => ({
  song: shown,
  arrangement,
  selection,
});

const marksFor = (view: ScoreView, preview: Workspace["preview"]): Box[] =>
  preview?.change.bars.flatMap((range) => view.boxesOfBars(range)) ?? [];

const wordsFor = (
  view: ScoreView,
  lyrics: readonly LyricLine[],
  song: Workspace["shown"],
  scale: number,
): LyricPiece[] =>
  placeLyrics(
    lyrics,
    view.lyricRows(),
    (ms) => {
      const at = barShareAt(song, ms);
      return at && view.spotOf(at.bar, at.share);
    },
    scale,
  );
function onPick(workspace: Workspace, pick: ScorePick): void {
  const { shown: song, arrangement, editing, player, select } = workspace;
  const beat = beatAt(song, arrangement, pick);
  if (!editing) {
    const meter = song.bars[pick.bar];
    if (meter) player.seek(timeOf(song, pick.bar, beat?.tick ?? 0));
    return;
  }
  const note =
    pick.string === null ? null : noteAt(song, arrangement, { ...pick, string: pick.string });
  if (note) select({ type: "note", noteId: note.id });
  else select(beat ? { type: "beat", beatId: beat.id } : null);
}

function PaperSkeleton() {
  return (
    <div className="paper-skeleton" role="status" aria-label="Drawing the tab">
      {[0, 1, 2].map((i) => (
        <span key={i} />
      ))}
    </div>
  );
}
