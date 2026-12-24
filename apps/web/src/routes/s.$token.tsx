import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { SharedSongPage } from "../components/share/shared-song-page.tsx";
import { ErrorScreen } from "../components/ui/screens.tsx";
import { RequestError } from "../lib/api/errors.ts";
import { sharedQuery } from "../lib/api/queries.ts";

export const Route = createFileRoute("/s/$token")({ component: SharePage });

function SharePage() {
  const { token } = Route.useParams();
  const { data: song, error, refetch } = useQuery(sharedQuery(token));
  if (song) return <SharedSongPage song={song} />;
  if (error instanceof RequestError && ["not_found", "invalid_request"].includes(error.code))
    return (
      <main
        className="mx-auto grid min-h-dvh max-w-xl content-center gap-4 p-6"
        data-testid="share-gone"
      >
        <h1 className="text-3xl">This link does not work</h1>
        <p className="text-lg text-soft">
          It may have been replaced or switched off. Ask the person who sent it for a new one.
        </p>
      </main>
    );
  if (error) return <ErrorScreen error={error} reset={() => void refetch()} />;
  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-6" role="status" aria-label="Opening the song">
      <div className="skeleton h-12 max-w-md" />
      <div className="skeleton h-96" />
    </main>
  );
}
