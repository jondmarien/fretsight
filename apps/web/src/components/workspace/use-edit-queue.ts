import type { SongAnalysis, SongDetail } from "@fretsight/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { songKey } from "../../lib/api/queries.ts";
import { EditQueue, type SavedSong } from "../../lib/edit/edit-queue.ts";

const LEAVE_QUESTION = "Your last edits are not saved yet. Leave and lose them?";

/** One queue for as long as the song is open. Saved songs go to the cache, newer ones come from it. */
export function useEditQueue(detail: SongDetail, analysis: SongAnalysis): EditQueue {
  const client = useQueryClient();
  const [queue] = useState(() => {
    const remember = (song: SongDetail): SavedSong => {
      client.setQueryData(songKey(song.id), song);
      if (!song.analysis) throw new Error("The server lost the analysis of this song");
      return { song: song.analysis, revision: song.revision };
    };
    return new EditQueue(
      { song: analysis, revision: detail.revision },
      {
        save: async (revision, edits) => remember(await api.patchSong(detail.id, revision, edits)),
        reload: async () => remember(await api.song(detail.id)),
      },
    );
  });

  useEffect(
    () => queue.receive({ song: analysis, revision: detail.revision }),
    [queue, analysis, detail.revision],
  );

  // Within the app a save that is under way finishes by itself. One that failed would be lost.
  const wantsToStay = useCallback(
    () => queue.state.get().problem?.kind === "unsaved" && !window.confirm(LEAVE_QUESTION),
    [queue],
  );
  const hasUnsaved = useCallback(() => queue.hasUnsaved, [queue]);
  useBlocker({ shouldBlockFn: wantsToStay, enableBeforeUnload: hasUnsaved });

  return queue;
}
