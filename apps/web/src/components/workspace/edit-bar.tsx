import type { Edit } from "@fretsight/schema";
import { formatSigned } from "../../lib/format.ts";
import { notesInOrder } from "../../lib/edit/positions.ts";
import { barIndexAt } from "../../lib/player/timeline.ts";
import { useStore } from "../../lib/use-store.ts";
import { RedoIcon, UndoIcon } from "../ui/icons.tsx";
import { ChordEditor } from "./chord-editor.tsx";
import { useWorkspace } from "./context.ts";
import { AddNoteEditor, NoteEditor } from "./note-editor.tsx";

export const SYNC_STEP_MS = 10;
const SYNC_LIMIT_MS = 10_000;

export function nudgeSync({ queue }: Pick<ReturnType<typeof useWorkspace>, "queue">, ms: number) {
  const current = queue.state.get().song.syncOffsetMs;
  const next = Math.min(SYNC_LIMIT_MS, Math.max(-SYNC_LIMIT_MS, current + ms));
  if (next !== current) queue.submit([{ type: "setSyncOffset", ms: next }]);
}

/** Sits above the player while editing, so nothing pops up over the music. */
export function EditBar({ onRename }: { onRename: () => void }) {
  const { queue, song, selection, select, rearranging } = useWorkspace();
  const canUndo = useStore(queue.state, (state) => state.canUndo);
  const canRedo = useStore(queue.state, (state) => state.canRedo);
  const saving = useStore(queue.state, (state) => state.saving);
  const unsaved = useStore(queue.state, (state) => state.problem?.kind === "unsaved");
  const apply = (edit: Edit): boolean => queue.submit([edit]);

  return (
    <section className="edit-bar" aria-label="Edit" data-testid="edit-bar">
      <div className="edit-bar-main">
        {rearranging ? (
          <p>Editing continues as soon as the new arrangement is ready.</p>
        ) : selection?.type === "chord" ? (
          <ChordEditor
            key={selection.chordId}
            chordId={selection.chordId}
            onApply={apply}
            onDone={() => select(null)}
          />
        ) : selection?.type === "note" ? (
          <NoteEditor noteId={selection.noteId} onApply={apply} onSelect={select} />
        ) : selection?.type === "beat" ? (
          <AddNoteEditor
            key={selection.beatId}
            beatId={selection.beatId}
            onApply={apply}
            onSelect={select}
          />
        ) : (
          <Overview offsetMs={song.syncOffsetMs} onRename={onRename} />
        )}
      </div>
      <div className="edit-bar-history">
        <span className="text-sm text-soft max-sm:sr-only" role="status" data-testid="save-state">
          {saving ? "Saving…" : unsaved ? "Not saved" : canUndo ? "Saved" : ""}
        </span>
        <button
          type="button"
          className="btn btn-quiet btn-square"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!canUndo || rearranging}
          onClick={() => queue.undo()}
          data-testid="undo"
        >
          <UndoIcon />
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-square"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!canRedo || rearranging}
          onClick={() => queue.redo()}
          data-testid="redo"
        >
          <RedoIcon />
        </button>
      </div>
    </section>
  );
}

interface OverviewProps {
  offsetMs: number;
  onRename: () => void;
}

function Overview({ offsetMs, onRename }: OverviewProps) {
  const workspace = useWorkspace();
  const { song, arrangement, player, timeline, select } = workspace;

  /** The way in for people who do not use a mouse: start at the note being played. */
  const pickNote = (): void => {
    const bar = barIndexAt(timeline.bars, player.positionMs);
    const notes = notesInOrder(song, arrangement);
    const first = notes.find((n) => n.bar >= bar) ?? notes[0];
    if (first) select({ type: "note", noteId: first.note.id });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
      <p className="max-w-[52ch]">
        Pick a chord or a note to change it, or a gap between notes to add one.{" "}
        <button type="button" className="link" onClick={pickNote} data-testid="pick-note">
          Start at the current bar
        </button>
        , or{" "}
        <button type="button" className="link" onClick={onRename} data-testid="open-details">
          rename the song and its sections
        </button>
        .
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Sync">
        <span className="font-semibold max-sm:basis-full">Tab against recording</span>
        <button
          type="button"
          className="btn"
          title="Tab earlier by 10 ms (,)"
          onClick={() => nudgeSync(workspace, -SYNC_STEP_MS)}
          data-testid="sync-earlier"
        >
          Earlier
        </button>
        <output className="min-w-18 text-center tabular-nums" data-testid="sync-offset">
          {formatSigned(Math.round(offsetMs))} ms
        </output>
        <button
          type="button"
          className="btn"
          title="Tab later by 10 ms (.)"
          onClick={() => nudgeSync(workspace, SYNC_STEP_MS)}
          data-testid="sync-later"
        >
          Later
        </button>
      </div>
    </div>
  );
}
