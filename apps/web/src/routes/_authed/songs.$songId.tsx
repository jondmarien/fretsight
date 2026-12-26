import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { preload } from "react-dom";
import { SongStatusPage } from "../../components/library/song-status-page.tsx";
import { ErrorScreen, NotFoundScreen } from "../../components/ui/screens.tsx";
import { SongWorkspace } from "../../components/workspace/song-workspace.tsx";
import { WorkspaceSkeleton } from "../../components/workspace/workspace-skeleton.tsx";
import { RequestError } from "../../lib/api/errors.ts";
import { songQuery } from "../../lib/api/queries.ts";
import { MUSIC_FONT } from "../../lib/score/font.ts";

export const Route = createFileRoute("/_authed/songs/$songId")({
  // Everything a tab needs is fetched at once. The code of alphaTab is the largest part, and without
  // this the song would wait for it, and the music font for the song. Nothing here is waited for.
  loader: ({ context, params }) => {
    preload(MUSIC_FONT, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
    void context.queryClient.prefetchQuery(songQuery(params.songId));
  },
  component: SongPage,
});

function SongPage() {
  const { songId } = Route.useParams();
  const { data: song, error, refetch } = useQuery(songQuery(songId));

  if (song?.status === "ready" && song.analysis)
    return <SongWorkspace key={song.id} detail={song} analysis={song.analysis} />;
  if (song) return <SongStatusPage song={song} />;
  if (error instanceof RequestError && error.code === "not_found") return <NotFoundScreen />;
  if (error) return <ErrorScreen error={error} reset={() => void refetch()} />;
  return <WorkspaceSkeleton />;
}
