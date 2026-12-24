import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api/client.ts";
import { songKey } from "../../lib/api/queries.ts";
import { failureMessage } from "../../lib/messages.ts";
import { CopyField } from "../ui/copy-field.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace } from "./context.ts";

export function ShareDialog({ onClose }: { onClose: () => void }) {
  const { detail } = useWorkspace();
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: songKey(detail.id) });
  const create = useMutation({ mutationFn: () => api.share(detail.id), onSuccess: refresh });
  const stop = useMutation({
    mutationFn: () => api.unshare(detail.id),
    onSuccess: () => {
      create.reset();
      return refresh();
    },
  });
  const error = create.error ?? stop.error;

  return (
    <Dialog title="Share this song" onClose={onClose} testId="share-dialog">
      <div className="grid gap-5">
        <p>
          Anyone with the link can read the chords and the tab, and print them. They cannot hear the
          recording, change anything, or see your other songs.
        </p>
        {create.data ? (
          <div className="grid gap-2">
            <CopyField
              label="Link"
              value={new URL(create.data.path, window.location.origin).href}
              testId="share-link"
            />
            <p className="text-sm text-soft">Copy it now. It is not shown again.</p>
          </div>
        ) : detail.shared ? (
          <p data-testid="already-shared">
            This song has a link already. It was shown only once, so if you lost it, make a new one.
            The old link then stops working.
          </p>
        ) : null}
        {error ? <Problem>{failureMessage(error)}</Problem> : null}
        <div className="flex flex-wrap gap-3">
          {create.data ? null : (
            <button
              type="button"
              className="btn btn-main"
              disabled={create.isPending}
              onClick={() => create.mutate()}
              data-testid="create-share"
            >
              {detail.shared ? "Make a new link" : "Create link"}
            </button>
          )}
          {detail.shared || create.data ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={stop.isPending}
              onClick={() => stop.mutate()}
              data-testid="stop-sharing"
            >
              Stop sharing
            </button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
