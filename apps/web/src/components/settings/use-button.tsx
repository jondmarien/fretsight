import type { AstraProvider } from "@fretsight/schema";
import { api } from "../../lib/api/client.ts";
import { useAstraChange } from "../../lib/api/mutations.ts";
import { failureMessage } from "../../lib/messages.ts";
import { Problem } from "../ui/screens.tsx";

/** Goes back to something that is already set up. */
export function UseButton({ provider }: { provider: AstraProvider }) {
  const choose = useAstraChange(() => api.chooseProvider(provider));
  return (
    <>
      <button
        type="button"
        className="btn btn-main justify-self-start"
        disabled={choose.isPending}
        onClick={() => choose.mutate()}
        data-testid={`use-${provider}`}
      >
        {provider === "openai" ? "Use OpenAI" : "Use your own AI"}
      </button>
      {choose.error ? <Problem>{failureMessage(choose.error)}</Problem> : null}
    </>
  );
}
