import type { SongDetail } from "@fretsight/schema";
import { Link } from "@tanstack/react-router";
import { useRetrySong } from "../../lib/api/mutations.ts";
import { failureMessage, needsOtherFile, songErrorMessage } from "../../lib/messages.ts";
import { useTitle } from "../../lib/use-title.ts";
import { BackIcon } from "../ui/icons.tsx";
import { Problem } from "../ui/screens.tsx";
import { AttachAudio } from "./attach-audio.tsx";
import { JobProgress } from "./job-progress.tsx";

/** What a song's page shows until there is something to play. */
export function SongStatusPage({ song }: { song: SongDetail }) {
  useTitle(song.title);
  const byline = song.artist ?? song.youtube?.channel;
  return (
    <main
      className="grid min-h-dvh grid-rows-[auto_1fr] px-4 pt-2 pb-6 sm:px-6"
      data-testid="song-status"
      data-status={song.status}
    >
      <Link to="/" className="btn btn-quiet -ml-3 justify-self-start">
        <BackIcon />
        Your songs
      </Link>
      <div className="mx-auto grid w-full max-w-xl content-center gap-6 pb-20">
        <div className="grid gap-1">
          <h1 className="text-3xl">{song.title}</h1>
          {byline ? <p className="text-lg text-soft">{byline}</p> : null}
        </div>
        <Body song={song} />
      </div>
    </main>
  );
}

function Body({ song }: { song: SongDetail }) {
  if (song.status === "needs_audio")
    return (
      <>
        <div className="grid gap-2">
          <p className="text-lg">
            {song.error?.code === "ytdlp_disabled"
              ? "This server does not download from YouTube, so it needs a file of the song."
              : song.error?.code === "youtube_blocked"
                ? "YouTube refused to hand over the audio, so this needs a file of the song."
                : "This song needs a recording before it can be worked out."}
          </p>
          <p className="text-soft">
            Any audio or video file will do. Use the same version as the video, so that both stay in
            step.
          </p>
        </div>
        <AttachAudio songId={song.id}>Choose a file</AttachAudio>
      </>
    );
  if (song.status === "failed") return <Failed song={song} />;
  return (
    <>
      <JobProgress job={song.job} />
      <p className="text-soft">
        This takes a few minutes. You can leave, it goes on without you and shows up in your songs.
      </p>
    </>
  );
}

function Failed({ song }: { song: SongDetail }) {
  const retry = useRetrySong(song.id);
  const useless = needsOtherFile(song.error?.code);
  return (
    <>
      <p className="text-lg">
        {songErrorMessage(song.error?.code ?? "analysis_failed")}{" "}
        {useless
          ? "Use another recording of the song."
          : "You can try again, or use another recording of the song."}
      </p>
      <div className="flex flex-wrap items-start gap-3">
        {useless ? null : (
          <button
            type="button"
            className="btn"
            disabled={retry.isPending}
            onClick={() => retry.mutate()}
            data-testid="retry-song"
          >
            Try again
          </button>
        )}
        <AttachAudio songId={song.id}>Use another file</AttachAudio>
      </div>
      {retry.error ? <Problem>{failureMessage(retry.error)}</Problem> : null}
    </>
  );
}
