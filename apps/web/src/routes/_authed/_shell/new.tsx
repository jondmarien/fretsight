import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { FromFile } from "../../../components/new-song/from-file.tsx";
import { FromMicrophone } from "../../../components/new-song/from-microphone.tsx";
import { FromYouTube } from "../../../components/new-song/from-youtube.tsx";
import { RecordingNotice } from "../../../components/new-song/recording-notice.tsx";
import { configQuery } from "../../../lib/api/queries.ts";
import { useTitle } from "../../../lib/use-title.ts";

export const Route = createFileRoute("/_authed/_shell/new")({ component: NewSongPage });

function NewSongPage() {
  useTitle("Bring a song");
  const { data: config } = useQuery(configQuery);
  const navigate = useNavigate();
  const open = (songId: string): void =>
    void navigate({ to: "/songs/$songId", params: { songId } });

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      <div className="grid max-w-3xl gap-10">
        <div className="grid gap-3">
          <h1 className="text-3xl">Bring a song</h1>
          <RecordingNotice />
        </div>
        <FromYouTube config={config} onCreated={open} />
        <FromFile config={config} onCreated={open} />
        <FromMicrophone config={config} onCreated={open} />
      </div>
    </main>
  );
}
