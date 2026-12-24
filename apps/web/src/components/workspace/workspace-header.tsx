import { Link } from "@tanstack/react-router";
import { capoText } from "../../lib/tuning.ts";
import {
  BackIcon,
  ExportIcon,
  KeyboardIcon,
  PencilIcon,
  ShareIcon,
  TuningIcon,
} from "../ui/icons.tsx";
import { ThemeButton } from "../ui/theme-button.tsx";
import { useWorkspace } from "./context.ts";

export type OpenDialog = "tuning" | "share" | "export" | "help" | "details";

interface WorkspaceHeaderProps {
  onOpen: (dialog: OpenDialog) => void;
  onToggleEdit: () => void;
}

export function WorkspaceHeader({ onOpen, onToggleEdit }: WorkspaceHeaderProps) {
  const { song, editing } = useWorkspace();
  const facts = [
    song.key ? `${song.key.tonic} ${song.key.mode}` : null,
    `${Math.round(song.tempoBpm)} BPM`,
  ].filter(Boolean);

  return (
    <header className="workspace-header">
      <Link to="/" className="btn btn-quiet btn-square" aria-label="Your songs" title="Your songs">
        <BackIcon />
      </Link>
      <div className="workspace-title">
        <h1 data-testid="song-title">{song.title}</h1>
        <p className="truncate text-sm text-soft">
          {song.artist ? <span>{song.artist}, </span> : null}
          <span className="tabular-nums">{facts.join(", ")}</span>
        </p>
      </div>
      <div className="workspace-actions">
        <button
          type="button"
          className="btn"
          onClick={() => onOpen("tuning")}
          title="Tuning, capo and transpose"
          data-testid="open-tuning"
        >
          <TuningIcon />
          <span className="tuning-chip" data-testid="setup">
            {song.tuning.name}, {capoText(song.capo)}
          </span>
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={editing}
          onClick={onToggleEdit}
          title="Edit (E)"
          data-testid="toggle-edit"
        >
          <PencilIcon />
          <span className="max-sm:sr-only">Edit</span>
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
          title="Print or export"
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
