import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AstraFacts } from "../../../components/settings/astra-facts.tsx";
import { AstraKey } from "../../../components/settings/astra-key.tsx";
import { AstraLimit } from "../../../components/settings/astra-limit.tsx";
import { AudioStorage } from "../../../components/settings/audio-storage.tsx";
import { ServerKeyUsers } from "../../../components/settings/server-key-users.tsx";
import { ErrorScreen, Problem } from "../../../components/ui/screens.tsx";
import { astraQuery } from "../../../lib/api/queries.ts";
import { sessionQuery } from "../../../lib/auth.ts";
import { keyProblem } from "../../../lib/coach/problems.ts";
import { useTitle } from "../../../lib/use-title.ts";

export const Route = createFileRoute("/_authed/_shell/settings")({ component: SettingsPage });

function SettingsPage() {
  useTitle("Settings");
  const { data: user } = useSuspenseQuery(sessionQuery);
  const { data: status, error, refetch } = useQuery(astraQuery);

  if (!status && error) return <ErrorScreen error={error} reset={() => void refetch()} />;
  return (
    <main className="mx-auto w-full max-w-5xl px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      <h1 className="mb-8 text-3xl">Settings</h1>
      {status ? (
        <div className="settings">
          <div className="settings-main">
            <section className="grid gap-4" aria-labelledby="astra">
              <h2 id="astra" className="text-xl font-bold">
                Wren
              </h2>
              <p className="max-w-[62ch]">
                Wren is your guitar coach, run by OpenAI's models GPT-6.3 Astra and GPT-6.2 Sol.
                With a key it corrects the chords and notes of every new song, gives you playing
                tips, and coaches you next to the tab. Without one, everything else works as before.
              </p>
              {status.problem ? (
                <Problem testId="astra-problem">
                  <p className="min-w-0 flex-1 basis-64">
                    {keyProblem(status.problem, status).message}
                  </p>
                </Problem>
              ) : null}
              <AstraKey status={status} />
            </section>
            <AstraLimit status={status} />
            {user?.isAdmin ? <ServerKeyUsers hasServerKey={status.source !== "none"} /> : null}
            {user?.isAdmin ? <AudioStorage /> : null}
          </div>
          <AstraFacts sendsAudio={status.sendsAudio} />
        </div>
      ) : (
        <div className="grid gap-3" aria-label="Loading your settings" role="status">
          <div className="skeleton h-24" />
          <div className="skeleton h-40" />
        </div>
      )}
    </main>
  );
}
