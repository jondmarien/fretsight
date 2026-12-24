import type { ArrangementId } from "@fretsight/schema";
import { beatAt, noteAt, timeOf, toAlphaTex, toFlatSyncPoints } from "@fretsight/score";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { firstChangedBar } from "../../lib/score/first-change.ts";
import { type Box, type ScorePick, ScoreView } from "../../lib/score/score-view.ts";
import { boxFor } from "../../lib/score/selection-box.ts";
import { useLatest } from "../../lib/use-latest.ts";
import { useStore } from "../../lib/use-store.ts";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace } from "./context.ts";

interface ScorePanelProps {
  scale: number;
  /** Lets export and print reach the score that is on screen. */
  view: RefObject<ScoreView | null>;
}

/** The tab on its sheet of paper. alphaTab draws it; this keeps it in step with song and player. */
export function ScorePanel({ scale, view }: ScorePanelProps) {
  const workspace = useWorkspace();
  const { player, song, arrangement, editing, selection } = workspace;
  const sheet = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ song: typeof song; arrangement: ArrangementId } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const latest = useLatest(workspace);
  const playing = useStore(player.state, (state) => state.playing);
  const rate = useStore(player.state, (state) => state.rate);
  const jumps = useStore(player.state, (state) => state.jumps);

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the scale has its own effect; `latest` never changes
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
      scale,
      onPick: (pick) => onPick(latest.current, pick),
      onRendered: () => {
        setStatus("ready");
        setBox(boxFor(created, latest.current));
      },
      onError: () => setStatus("failed"),
    });
    view.current = created;
    drawn.current = null;
    return () => {
      view.current = null;
      created.destroy();
    };
  }, [player, view]);

  const syncPoints = useMemo(
    () => toFlatSyncPoints(song),
    [song.bars, song.syncPoints, song.syncOffsetMs],
  );

  useEffect(() => {
    const before = drawn.current;
    const from =
      before?.arrangement === arrangement ? firstChangedBar(before.song, song, arrangement) : 0;
    drawn.current = { song, arrangement };
    if (from === null) view.current?.setSyncPoints(syncPoints);
    // Written without the offset, so that nudging the sync can never look like new music.
    else
      view.current?.show(toAlphaTex({ ...song, syncOffsetMs: 0 }, [arrangement]), syncPoints, from);
  }, [player, song, arrangement, syncPoints, view]);

  useEffect(() => view.current?.setPlaying(playing), [player, playing, view]);
  useEffect(() => view.current?.setRate(rate), [player, rate, view]);
  useEffect(() => view.current?.setScale(scale), [scale, view]);
  useEffect(() => {
    if (!playing) view.current?.sync();
  }, [jumps, playing, view]);
  useEffect(() => {
    setBox(view.current ? boxFor(view.current, latest.current) : null);
  }, [selection, song, arrangement, latest, view]);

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
      <div className="paper" data-editing={editing || undefined} data-status={status}>
        <div className="paper-sheet">
          <div ref={sheet} data-testid="score-sheet" />
          {box ? (
            <span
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

function onPick(workspace: ReturnType<typeof useWorkspace>, pick: ScorePick): void {
  const { song, arrangement, editing, player, select } = workspace;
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
