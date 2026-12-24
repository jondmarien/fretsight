import type { SongSummary } from "@fretsight/schema";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useDeleteSong, useRetrySong } from "../../lib/api/mutations.ts";
import { formatTime } from "../../lib/format.ts";
import { failureMessage, needsOtherFile, songErrorMessage } from "../../lib/messages.ts";
import { TrashIcon } from "../ui/icons.tsx";
import { AttachAudio } from "./attach-audio.tsx";
import { DeleteDialog } from "./delete-dialog.tsx";
import { JobProgress } from "./job-progress.tsx";

const SOURCES = { youtube: "YouTube", upload: "File", recording: "Recorded" } as const;

export function SongRow({ song }: { song: SongSummary }) {
  const [asking, setAsking] = useState(false);
  const remove = useDeleteSong(song.id);
  const details = [
    song.artist ?? song.youtube?.channel,
    SOURCES[song.source],
    song.durationMs ? formatTime(song.durationMs) : null,
  ].filter(Boolean);

  return (
    <li className="song-row" data-testid="song-row" data-status={song.status}>
      <div className="min-w-0">
        <h2 className="font-song text-xl leading-snug font-semibold">
          <Link
            to="/songs/$songId"
            params={{ songId: song.id }}
            className="song-row-link"
            data-testid="song-link"
          >
            {song.title}
          </Link>
        </h2>
        <p className="text-sm text-soft">{details.join(", ")}</p>
      </div>
      <div className="song-row-state">
        <SongState song={song} />
      </div>
      <button
        type="button"
        className="btn btn-quiet btn-square song-row-delete"
        aria-label={`Delete ${song.title}`}
        data-testid="delete-song"
        onClick={() => setAsking(true)}
      >
        <TrashIcon />
      </button>
      {asking ? (
        <DeleteDialog
          title={song.title}
          pending={remove.isPending}
          problem={remove.error ? failureMessage(remove.error) : null}
          onCancel={() => setAsking(false)}
          onConfirm={() => remove.mutate()}
        />
      ) : null}
    </li>
  );
}

function SongState({ song }: { song: SongSummary }) {
  if (song.status === "queued" || song.status === "processing")
    return <JobProgress job={song.job} />;
  if (song.status === "needs_audio")
    return (
      <div className="grid gap-2">
        <p className="text-sm">
          {song.error?.code === "youtube_blocked"
            ? "YouTube would not hand over the audio."
            : "This one needs a recording."}{" "}
          Add a file of the song to go on.
        </p>
        <AttachAudio songId={song.id}>Add audio</AttachAudio>
      </div>
    );
  if (song.status === "failed") return <FailedState song={song} />;
  return song.job ? <JobProgress job={song.job} /> : null;
}

function FailedState({ song }: { song: SongSummary }) {
  const retry = useRetrySong(song.id);
  return (
    <div className="grid gap-2" data-testid="song-failed">
      <p className="text-sm text-danger">
        {songErrorMessage(song.error?.code ?? "analysis_failed")}
      </p>
      {needsOtherFile(song.error?.code) ? (
        <AttachAudio songId={song.id}>Use another file</AttachAudio>
      ) : (
        <button
          type="button"
          className="btn justify-self-start"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
          data-testid="retry-song"
        >
          Try again
        </button>
      )}
      {retry.error ? <p className="text-sm text-danger">{failureMessage(retry.error)}</p> : null}
    </div>
  );
}
