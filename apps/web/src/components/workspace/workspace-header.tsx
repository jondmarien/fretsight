import { Link } from "@tanstack/react-router";
import { tempoAt } from "../../lib/player/tempo.ts";
import { capoText } from "../../lib/tuning.ts";
import { useStore } from "../../lib/use-store.ts";
import {
  BackIcon,
  CoachIcon,
  ExportIcon,
  KeyboardIcon,
  PencilIcon,
  ShareIcon,
  TuningIcon,
} from "../ui/icons.tsx";
import { ThemeButton } from "../ui/theme-button.tsx";
import { useWorkspace } from "./context.ts";

export type OpenDialog = "tuning" | "share" | "export" | "help" | "details" | "shapes";

interface WorkspaceHeaderProps {
  onOpen: (dialog: OpenDialog) => void;
  onToggleEdit: () => void;
  coachOpen: boolean;
  /** An answer came in while the coach was closed. */
  coachHasNews: boolean;
  onToggleCoach: () => void;
}

const DECIDE_FIRST = "Accept or discard the preview first";

export function WorkspaceHeader(props: WorkspaceHeaderProps) {
  const { onOpen, onToggleEdit, coachOpen, coachHasNews, onToggleCoach } = props;
  const { player, song, editing, preview } = useWorkspace();
  const rate = useStore(player.state, (state) => state.rate);
  const { bpm, change } = tempoAt(song.tempoBpm, rate);
  const isPreviewing = preview !== null;
  const facts = [
    song.key ? `${song.key.tonic} ${song.key.mode}` : null,
    `${bpm} BPM${change && ` (${change})`}`,
  ].filter(Boolean);

  return (
    <header className="workspace-header">
      <Link to="/" className="btn btn-quiet btn-square" aria-label="Your songs" title="Your songs">
        <BackIcon />
      </Link>
      <div className="workspace-title">
        <h1 data-testid="song-title">{song.title}</h1>
        <button
          type="button"
          className="song-facts"
          title="About this song"
          onClick={() => onOpen("details")}
          data-testid="open-about"
        >
          <span className="sr-only">About this song: </span>
          {song.artist ? <span>{song.artist}, </span> : null}
          <span className="tabular-nums">{facts.join(", ")}</span>
        </button>
      </div>
      <div className="workspace-actions">
        <button
          type="button"
          className="btn"
          onClick={() => onOpen("tuning")}
          disabled={isPreviewing}
          title={isPreviewing ? DECIDE_FIRST : "Tuning, capo and transpose"}
          data-testid="open-tuning"
        >
          <TuningIcon />
          <span className="tuning-chip" data-testid="setup">
            {/* A tuning of your own is named after all six strings, which is too long here. */}
            {song.tuning.id === "custom" ? "Own tuning" : song.tuning.name}, {capoText(song.capo)}
          </span>
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={editing}
          onClick={onToggleEdit}
          disabled={isPreviewing}
          title={isPreviewing ? DECIDE_FIRST : "Edit (E)"}
          data-testid="toggle-edit"
        >
          <PencilIcon />
          <span className="max-sm:sr-only">Edit</span>
        </button>
        <button
          type="button"
          className="btn coach-toggle"
          aria-expanded={coachOpen}
          aria-controls="coach"
          onClick={onToggleCoach}
          title="Ask the coach (A)"
          data-news={coachHasNews || undefined}
          data-testid="toggle-coach"
        >
          <CoachIcon />
          <span className="max-sm:sr-only">Coach</span>
          {coachHasNews ? <span className="sr-only">, new answer</span> : null}
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-square"
          aria-label="Share"
          title="Share"
          onClick={() => onOpen("share")}
          data-testid="open-share"
        >
          <ShareIcon />
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-square"
          aria-label="Print or export"
          title={isPreviewing ? DECIDE_FIRST : "Print or export"}
          disabled={isPreviewing}
          onClick={() => onOpen("export")}
          data-testid="open-export"
        >
          <ExportIcon />
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-square max-sm:hidden"
          aria-label="Keys"
          title="Keys (?)"
          onClick={() => onOpen("help")}
          data-testid="open-help"
        >
          <KeyboardIcon />
        </button>
        <span className="max-sm:hidden">
          <ThemeButton />
        </span>
      </div>
    </header>
  );
}
