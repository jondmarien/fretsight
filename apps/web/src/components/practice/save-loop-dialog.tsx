import type { SavedLoop } from "@fretsight/schema";
import { api } from "../../lib/api/client.ts";
import { useLoopChange } from "../../lib/api/mutations.ts";
import { formText } from "../../lib/forms.ts";
import { failureMessage } from "../../lib/messages.ts";
import type { BarRange } from "../../lib/player/loop.ts";
import { barsName } from "../../lib/practice/place.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { Problem } from "../ui/screens.tsx";

interface SaveLoopDialogProps {
  songId: string;
  range: BarRange;
  /** Null for a loop that is not saved yet. */
  saved: SavedLoop | null;
  onClose: () => void;
}

/** Names a loop, or renames and deletes one. */
export function SaveLoopDialog({ songId, range, saved, onClose }: SaveLoopDialogProps) {
  const save = useLoopChange(songId, (name: string) =>
    saved
      ? api.renameLoop(songId, saved.id, name)
      : api.saveLoop(songId, { name, startBar: range.startBar, endBar: range.endBar }),
  );
  const remove = useLoopChange(songId, (loop: SavedLoop) => api.deleteLoop(songId, loop.id));
  const error = save.error ?? remove.error;
  const busy = save.isPending || remove.isPending;
  const bars = barsName(range);

  return (
    <Dialog title={saved ? "Edit loop" : "Save loop"} onClose={onClose} testId="save-loop-dialog">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const name = formText(new FormData(event.currentTarget), "name");
          if (name) save.mutate(name, { onSuccess: onClose });
        }}
      >
        <p className="text-soft">
          {saved ? `This loop is ${bars}.` : `Keeps ${bars} of this song, on all your devices.`}
        </p>
        <Field
          label="Name"
          name="name"
          defaultValue={saved?.name ?? bars.replace(/^b/, "B")}
          maxLength={60}
          required
          data-autofocus
          onFocus={(event) => event.target.select()}
          data-testid="loop-name"
        />
        {error ? <Problem>{failureMessage(error)}</Problem> : null}
        <div className="flex flex-wrap justify-between gap-3">
          <button type="submit" className="btn btn-main" disabled={busy} data-testid="loop-save">
            Save
          </button>
          {saved ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => remove.mutate(saved, { onSuccess: onClose })}
              data-testid="loop-delete"
            >
              Delete loop
            </button>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
