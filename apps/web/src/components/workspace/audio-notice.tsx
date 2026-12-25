import type { SongDetail } from "@fretsight/schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useRetrySong } from "../../lib/api/mutations.ts";
import { configQuery, songKey } from "../../lib/api/queries.ts";
import { keptFor } from "../../lib/format.ts";
import type { Player } from "../../lib/player/player.ts";
import { failureMessage, songErrorMessage } from "../../lib/messages.ts";
import { useStore } from "../../lib/use-store.ts";
import { AttachAudio } from "../library/attach-audio.tsx";
import { JobProgress } from "../library/job-progress.tsx";
import { Problem } from "../ui/screens.tsx";

/** Everything that can be wrong with the sound while the tab itself is fine. */
export function AudioNotice({ detail, player }: { detail: SongDetail; player: Player }) {
  const { data: config } = useQuery(configQuery);
  const fetchAgain = useRetrySong(detail.id);
  const client = useQueryClient();
  const failed = useStore(player.state, (state) => state.failed);

  // The files may have expired since this page was opened. The newest song tells.
  useEffect(() => {
    if (failed) void client.invalidateQueries({ queryKey: songKey(detail.id) });
  }, [client, failed, detail.id]);

  if (detail.job?.kind === "separate")
    return (
      <div className="notice" data-testid="audio-notice" data-reason="separating">
        <div className="min-w-64 flex-1">
          <p className="mb-2">
            Preparing the audio. You can read and edit the tab in the meantime.
          </p>
          <JobProgress job={detail.job} />
        </div>
      </div>
    );

  if (detail.job?.kind === "rearrange")
    return (
      <div className="notice" data-testid="audio-notice" data-reason="rearranging">
        <div className="min-w-64 flex-1">
          <p className="mb-2">
            Writing the tab for the new setup. The simplified versions are made from scratch.
          </p>
          <JobProgress job={detail.job} />
        </div>
      </div>
    );

  if (detail.tracks.length === 0) {
    const canFetch = detail.youtube !== null && config?.ytdlpEnabled === true;
    return (
      <div
        className="notice"
        data-testid="audio-notice"
        data-reason={detail.audioRemoved ? "removed" : "expired"}
      >
        <p className="min-w-0 flex-1 basis-72">
          <strong>The audio is gone, the tab is not.</strong>{" "}
          {detail.audioRemoved
            ? "The admin of this server deleted this recording to save storage space."
            : `This server keeps recordings for ${keptFor(config?.mediaTtlHours)}.`}{" "}
          Add the same recording again to play along. Your edits stay.
        </p>
        <AttachAudio songId={detail.id}>Add the file again</AttachAudio>
        {canFetch ? (
          <button
            type="button"
            className="btn"
            disabled={fetchAgain.isPending}
            onClick={() => fetchAgain.mutate()}
            data-testid="fetch-again"
          >
            Get it from YouTube again
          </button>
        ) : null}
        {fetchAgain.error ? <Problem>{failureMessage(fetchAgain.error)}</Problem> : null}
        {detail.error ? <Problem>{songErrorMessage(detail.error.code)}</Problem> : null}
      </div>
    );
  }

  if (failed)
    return (
      <Problem testId="player-problem">
        <p className="min-w-0 flex-1 basis-64">This track did not play.</p>
        <button type="button" className="btn" onClick={() => player.retry()}>
          Try again
        </button>
      </Problem>
    );

  if (detail.error)
    return (
      <Problem testId="job-problem">
        <p className="min-w-0 flex-1 basis-64">
          The last change to this song did not work. {songErrorMessage(detail.error.code)}
        </p>
      </Problem>
    );
  return null;
}
