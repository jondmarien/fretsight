import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { lazy } from "react";
import { PracticeLink } from "../../../components/practice/practice-link.tsx";
import { SongRow } from "../../../components/library/song-row.tsx";
import { PlusIcon } from "../../../components/ui/icons.tsx";
import { ErrorScreen } from "../../../components/ui/screens.tsx";
import { songsQuery } from "../../../lib/api/queries.ts";
import { useTitle } from "../../../lib/use-title.ts";

const DemoHome =
  import.meta.env.MODE === "demo"
    ? lazy(async () => ({ default: (await import("../../../demo/demo-home.tsx")).DemoHome }))
    : null;

export const Route = createFileRoute("/_authed/_shell/")({ component: HomePage });

function HomePage() {
  return DemoHome ? <DemoHome /> : <LibraryPage />;
}

function LibraryPage() {
  useTitle("Your songs");
  const { data: songs, error, refetch } = useQuery(songsQuery);

  if (!songs && error) return <ErrorScreen error={error} reset={() => void refetch()} />;
  if (songs?.length === 0) return <EmptyLibrary />;
  return (
    <main className="mx-auto w-full max-w-5xl px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl">Your songs</h1>
        <Link to="/new" className="btn btn-main" data-testid="new-song">
          <PlusIcon />
          New song
        </Link>
      </div>
      <PracticeLink />
      {songs ? (
        <ul data-testid="library">
          {songs.map((song) => (
            <SongRow key={song.id} song={song} />
          ))}
        </ul>
      ) : (
        <div className="grid gap-3" aria-label="Loading your songs" role="status">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-20" />
          ))}
        </div>
      )}
    </main>
  );
}

function EmptyLibrary() {
  return (
    <main
      className="mx-auto grid w-full max-w-2xl content-center gap-5 px-4 pb-24 sm:px-6"
      data-testid="library-empty"
    >
      <h1 className="text-3xl">What do you want to play?</h1>
      <p className="max-w-[58ch] text-lg text-soft">
        Bring a song as a YouTube link, a file, or something you play into the microphone. You get
        its chords and a tab, in time with the recording, and you can slow it down or take the
        guitar out.
      </p>
      <Link to="/new" className="btn btn-main min-h-12 justify-self-start" data-testid="new-song">
        <PlusIcon />
        Add your first song
      </Link>
      <p className="text-soft">A four-minute song takes a few minutes to work out.</p>
      <PracticeLink />
    </main>
  );
}
