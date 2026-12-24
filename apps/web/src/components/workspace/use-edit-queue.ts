import type { SongAnalysis, SongDetail } from "@fretsight/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { songKey } from "../../lib/api/queries.ts";
import { EditQueue, type SavedSong } from "../../lib/edit/edit-queue.ts";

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

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent): void => {
      if (queue.hasUnsaved) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [queue]);

  return queue;
}
