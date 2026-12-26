import type { ArrangementId, LyricLine, SongAnalysis, SongDetail } from "@fretsight/schema";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { configQuery, lyricsQuery } from "../../lib/api/queries.ts";
import { sessionQuery } from "../../lib/auth.ts";
import { barOf } from "../../lib/edit/positions.ts";
import type { CoachSession } from "../../lib/coach/session.ts";
import type { Selection } from "../../lib/edit/selection.ts";
import { formatTime } from "../../lib/format.ts";
import { failureMessage } from "../../lib/messages.ts";
import { timelineOf } from "../../lib/player/song-timeline.ts";
import { useOwnShapes } from "../../lib/own-shapes.ts";
import { usePlayer } from "../../lib/player/use-player.ts";
import type { BarRange } from "../../lib/player/loop.ts";
import { usePracticeSession, useSavedPractice } from "../../lib/practice/use-practice.ts";
import { saveLyricsOn, savedLyricsOn } from "../../lib/score/lyrics.ts";
import { saveScale, savedScale } from "../../lib/score/scale.ts";
import type { ScoreView } from "../../lib/score/score-view.ts";
import { useStore } from "../../lib/use-store.ts";
import { useTitle } from "../../lib/use-title.ts";
import { CoachPanel } from "../coach/coach-panel.tsx";
import { PreviewBar } from "../coach/preview-bar.tsx";
import { useCoach } from "../coach/use-coach.ts";
import { ResumeNotice } from "../practice/resume-notice.tsx";
import { StreakNotice } from "../practice/streak-notice.tsx";
import { AudioNotice } from "./audio-notice.tsx";
import { ChordChart } from "./chord-chart.tsx";
import { useWorkspace, type Workspace, WorkspaceProvider } from "./context.ts";
import { DetailsDialog } from "./details-dialog.tsx";
import { EditBar } from "./edit-bar.tsx";
import { ExportDialog } from "./export-dialog.tsx";
import { HelpDialog } from "./help-dialog.tsx";
import { NowPanel } from "./now-panel.tsx";
import { ProblemBanner } from "./problem-banner.tsx";
import { ScorePanel } from "./score-panel.tsx";
import { ShapesDialog } from "./shapes-dialog.tsx";
import { Transport } from "./transport.tsx";
import { TuningDialog } from "./tuning-dialog.tsx";
import { useEditQueue } from "./use-edit-queue.ts";
import { useShortcuts } from "./use-shortcuts.ts";
import { ArrangementPicker, LyricsToggle, ScalePicker, type SimpleStyle } from "./view-bar.tsx";
import { type OpenDialog, WorkspaceHeader } from "./workspace-header.tsx";
import { YouTubeFrame } from "./youtube-frame.tsx";

const DemoTour =
  import.meta.env.MODE === "demo" ? lazy(() => import("../../demo/demo-tour.tsx")) : null;

interface SongWorkspaceProps {
  detail: SongDetail;
  analysis: SongAnalysis;
}

const NO_LINES: readonly LyricLine[] = [];

export function SongWorkspace({ detail, analysis }: SongWorkspaceProps) {
  const queue = useEditQueue(detail, analysis);
  const song = useStore(queue.state, (state) => state.song);
  useTitle(song.title);
  const { bars, syncOffsetMs } = song;
  const timeline = useMemo(() => timelineOf({ bars, syncOffsetMs }), [bars, syncOffsetMs]);
  const practice = usePracticeSession(detail.id);
  const player = usePlayer(detail, song.durationMs, timeline, (created) =>
    practice.attach(created),
  );
  const savedLoops = useSavedPractice(detail.id, practice, player, bars.length);
  const [arrangement, setArrangement] = useState<ArrangementId>("original");
  const [simple, setSimple] = useState<SimpleStyle>("simple-picking");
  const [editing, setEditing] = useState(false);
  const [selection, select] = useState<Selection | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [scale, setScale] = useState(savedScale);
  const userId = useSuspenseQuery(sessionQuery).data?.id ?? "";
  const hasLyrics = useQuery(configQuery).data?.lyricsEnabled === true;
  const [wantsLyrics, setWantsLyrics] = useState(() => savedLyricsOn(userId));
  const lyricsOn = hasLyrics && wantsLyrics;
  const lyrics = useQuery({ ...lyricsQuery(detail), enabled: lyricsOn });
  const lines = (lyricsOn && lyrics.data?.lines) || NO_LINES;
  const otherVersion = lyrics.data?.otherVersion;
  /** On narrow screens only one of the two fits. */
  const [pane, setPane] = useState<Pane>("tab");
  const view = useRef<ScoreView | null>(null);
  const { ownShapes, setOwnShape } = useOwnShapes(detail.id);
  const closeDialog = useCallback(() => setDialog(null), []);
  /** `picked` is the bar that was being edited, which is probably what the question is about. */
  const [coachPanel, setCoachPanel] = useState<{ picked: BarRange | null } | null>(null);

  const showArrangement = (id: ArrangementId): void => {
    setArrangement(id);
    if (id !== "original") setSimple(id);
  };
  const coach = useCoach(detail.id, queue, (change) => {
    showArrangement(change.arrangement);
    setPane("tab");
    setEditing(false);
    select(null);
  });
  const showPane = (next: Pane): void => {
    setPane(next);
    // The chart and the coach share one place.
    if (next === "chords") setCoachPanel(null);
  };
  const { preview } = coach;
  const shown = preview?.side === "after" ? preview.change.song : song;
  const coachHasNews = useCoachNews(coach.session, coachPanel !== null);

  const workspace = useMemo<Workspace | null>(
    () =>
      player && {
        detail,
        song,
        shown,
        preview,
        timeline,
        player,
        queue,
        arrangement,
        editing,
        rearranging: detail.job?.kind === "rearrange",
        selection,
        select,
        savedLoops,
        ownShapes,
        setOwnShape,
      },
    [
      detail,
      song,
      shown,
      preview,
      timeline,
      player,
      queue,
      arrangement,
      editing,
      selection,
      savedLoops,
      ownShapes,
      setOwnShape,
    ],
  );
  // The coach takes the place of the chord chart, and editing needs the chart. So it is one or the other.
  const toggleEdit = (): void => {
    if (preview) return;
    if (!editing) setCoachPanel(null);
    setEditing(!editing);
    select(null);
  };
  const toggleCoach = (): void => {
    if (coachPanel) {
      setCoachPanel(null);
      return;
    }
    const bar = selection && barOf(song, arrangement, selection);
    setCoachPanel({ picked: bar === null ? null : { startBar: bar, endBar: bar + 1 } });
    setPane("tab");
    setEditing(false);
    select(null);
  };
  useShortcuts({
    workspace,
    toggleEdit,
    toggleCoach,
    coachOpen: coachPanel !== null,
    showHelp: () => setDialog("help"),
  });

  if (!workspace || !player) return null;
  return (
    <WorkspaceProvider value={workspace}>
      {DemoTour && (
        <Suspense fallback={null}>
          <DemoTour onArrangement={showArrangement} />
        </Suspense>
      )}
      <div
        className="workspace"
        data-pane={pane}
        data-editing={editing || undefined}
        data-coach={coachPanel ? "" : undefined}
        data-previewing={preview ? "" : undefined}
        data-testid="workspace"
      >
        <WorkspaceHeader
          onOpen={setDialog}
          onToggleEdit={toggleEdit}
          coachOpen={coachPanel !== null}
          coachHasNews={coachHasNews}
          onToggleCoach={toggleCoach}
        />
        <main className="workspace-main">
          <div className="workspace-side">
            <NowPanel />
            <VideoSlot />
            {coachPanel ? (
              <CoachPanel
                coach={coach}
                picked={coachPanel.picked}
                onClose={() => setCoachPanel(null)}
              />
            ) : (
              <ChordChart onShapes={() => setDialog("shapes")} />
            )}
          </div>
          <div className="workspace-score">
            <div className="view-bar">
              {preview ? (
                <PreviewBar key={preview.turnId} preview={preview} />
              ) : (
                <PanePicker pane={pane} onChange={showPane} />
              )}
              <div className="view-bar-tab">
                {preview ? null : (
                  <ArrangementPicker
                    value={arrangement}
                    simple={simple}
                    onChange={(id) => {
                      showArrangement(id);
                      if (selection?.type !== "chord") select(null);
                    }}
                  />
                )}
                {hasLyrics ? (
                  <LyricsToggle
                    on={lyricsOn}
                    onChange={(on) => {
                      setWantsLyrics(on);
                      saveLyricsOn(userId, on);
                    }}
                  />
                ) : null}
                <ScalePicker
                  scale={scale}
                  onChange={(next) => {
                    setScale(next);
                    saveScale(next);
                  }}
                />
              </div>
            </div>
            {lyricsOn && otherVersion ? (
              <p className="lyrics-note" role="status" data-testid="lyrics-note">
                These words are from another version, “{otherVersion.title}” (
                {formatTime(otherVersion.durationMs)}). Their timing is rough and can be many
                seconds off.
              </p>
            ) : null}
            {lyricsOn && lines.length === 0 ? (
              <p className="lyrics-note" role="status" data-testid="lyrics-note">
                {lyrics.isFetching
                  ? "Looking for the lyrics…"
                  : lyrics.error
                    ? failureMessage(lyrics.error)
                    : "No lyrics found for this song. They are looked up by title, artist and length. You can change the first two under Edit."}
              </p>
            ) : null}
            <ScorePanel scale={scale} view={view} lyrics={lines} />
          </div>
        </main>
        <div className="workspace-dock">
          <ProblemBanner />
          <AudioNotice detail={detail} player={player} />
          <ResumeNotice session={practice} />
          <StreakNotice />
          {editing ? <EditBar onRename={() => setDialog("details")} /> : null}
          <Transport />
        </div>
      </div>
      {dialog === "tuning" ? <TuningDialog onClose={closeDialog} /> : null}
      {dialog === "export" ? <ExportDialog view={view} onClose={closeDialog} /> : null}
      {dialog === "help" ? <HelpDialog onClose={closeDialog} /> : null}
      {dialog === "shapes" ? <ShapesDialog onClose={closeDialog} /> : null}
      {dialog === "details" ? <DetailsDialog onClose={closeDialog} /> : null}
    </WorkspaceProvider>
  );
}

type Pane = "tab" | "chords";

function PanePicker({ pane, onChange }: { pane: Pane; onChange: (pane: Pane) => void }) {
  return (
    <div className="segments pane-picker" role="group" aria-label="Show">
      <button
        type="button"
        aria-pressed={pane === "tab"}
        onClick={() => onChange("tab")}
        data-testid="pane-tab"
      >
        Tab
      </button>
      <button
        type="button"
        aria-pressed={pane === "chords"}
        onClick={() => onChange("chords")}
        data-testid="pane-chords"
      >
        Chords
      </button>
    </div>
  );
}

/** True while the newest answer has not been on screen yet. */
function useCoachNews(session: CoachSession, isOpen: boolean): boolean {
  const newest = useStore(
    session.state,
    (state) => state.turns.findLast((turn) => turn.status === "answered")?.id ?? 0,
  );
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    if (isOpen) setSeen(newest);
  }, [isOpen, newest]);
  return !isOpen && newest > seen;
}

/** Only there while YouTube is the source: its rules want the video visible when it plays. */
function VideoSlot() {
  const { player, detail } = useWorkspace();
  const source = useStore(player.state, (state) => state.source);
  if (source !== "youtube" || !detail.youtube) return null;
  return <YouTubeFrame videoId={detail.youtube.videoId} title={detail.youtube.title} />;
}
