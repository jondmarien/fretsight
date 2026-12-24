import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { SongStatusPage } from "../../components/library/song-status-page.tsx";
import { ErrorScreen, NotFoundScreen } from "../../components/ui/screens.tsx";
import { SongWorkspace } from "../../components/workspace/song-workspace.tsx";
import { WorkspaceSkeleton } from "../../components/workspace/workspace-skeleton.tsx";
import { RequestError } from "../../lib/api/errors.ts";
import { songQuery } from "../../lib/api/queries.ts";

export const Route = createFileRoute("/_authed/songs/$songId")({ component: SongPage });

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
