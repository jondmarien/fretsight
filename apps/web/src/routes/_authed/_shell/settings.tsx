import type { AstraProvider, AstraStatus } from "@fretsight/schema";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AstraFacts, OwnAiFacts } from "../../../components/settings/astra-facts.tsx";
import { AstraKey } from "../../../components/settings/astra-key.tsx";
import { AstraLimit } from "../../../components/settings/astra-limit.tsx";
import { AudioStorage } from "../../../components/settings/audio-storage.tsx";
import { OwnAi } from "../../../components/settings/own-ai.tsx";
import { ErrorScreen, Problem } from "../../../components/ui/screens.tsx";
import { astraQuery, configQuery } from "../../../lib/api/queries.ts";
import { sessionQuery } from "../../../lib/auth.ts";
import { keyProblem } from "../../../lib/coach/problems.ts";
import { useTitle } from "../../../lib/use-title.ts";

const PROVIDERS: { id: AstraProvider; name: string }[] = [
  { id: "openai", name: "OpenAI" },
  { id: "endpoint", name: "Your own AI" },
];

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
        <PluckySettings status={status} isAdmin={user?.isAdmin === true} />
      ) : (
        <div className="grid gap-3" aria-label="Loading your settings" role="status">
          <div className="skeleton h-24" />
          <div className="skeleton h-40" />
        </div>
      )}
    </main>
  );
}

function PluckySettings({ status, isAdmin }: { status: AstraStatus; isAdmin: boolean }) {
  // Until the server has said so, nothing is offered that it may refuse.
  const mayUseOwnAi = useQuery(configQuery).data?.publicServer === false;
  // Only at first what is in use: what somebody has open must not close when they save or delete it.
  const [picked, setPicked] = useState<AstraProvider>(
    status.source === "endpoint" ? "endpoint" : "openai",
  );
  const shown = mayUseOwnAi ? picked : "openai";
  return (
    <div className="settings">
      <div className="settings-main">
        <section className="grid gap-4" aria-labelledby="astra">
          <h2 id="astra" className="text-xl font-bold">
            Plucky
          </h2>
          <p className="max-w-[62ch]">
            Plucky is your guitar coach. It explains the song next to the tab and rewrites bars for
            you.{" "}
            {shown === "openai"
              ? "With a key it is run by OpenAI's models GPT-6.3 Astra and GPT-6.2 Sol, and it also corrects the chords and notes of every new song."
              : "It can be run by a model on your own computer, with Ollama, LM Studio, llama.cpp or anything else that speaks the same language."}{" "}
            Without Plucky, everything else works as before.
          </p>
          {status.problem ? (
            <Problem testId="astra-problem">
              <p className="min-w-0 flex-1 basis-64">
                {keyProblem(status.problem, status).message}
              </p>
            </Problem>
          ) : null}
          {mayUseOwnAi ? (
            <div className="segments justify-self-start" role="group" aria-label="What answers">
              {PROVIDERS.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={shown === id}
                  onClick={() => setPicked(id)}
                  data-testid={`provider-${id}`}
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}
          {shown === "openai" ? <AstraKey status={status} /> : <OwnAi status={status} />}
        </section>
        {shown === "openai" ? <AstraLimit status={status} /> : null}
        {isAdmin ? <AudioStorage /> : null}
      </div>
      {shown === "openai" ? <AstraFacts /> : <OwnAiFacts />}
    </div>
  );
}
