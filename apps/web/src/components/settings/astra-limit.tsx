import type { AstraStatus } from "@fretsight/schema";
import { useState } from "react";
import { api } from "../../lib/api/client.ts";
import { useAstraChange } from "../../lib/api/mutations.ts";
import { formText } from "../../lib/forms.ts";
import { failureMessage } from "../../lib/messages.ts";
import { formatUsd, parseCap } from "../../lib/money.ts";
import { Field } from "../ui/field.tsx";

/** What this month has cost, and where it has to stop. The limit is only for a key of your own. */
export function AstraLimit({ status }: { status: AstraStatus }) {
  const { source, spentUsd, capUsd } = status;
  if (source === "none" && spentUsd === 0) return null;
  const cap = source === "own" ? capUsd : null;
  const share = cap ? Math.min(1, spentUsd / cap) : 0;

  return (
    <section className="grid max-w-xl gap-4" aria-labelledby="spending">
      <h2 id="spending" className="text-xl font-bold">
        This month
      </h2>
      <div className="grid gap-2">
        <p data-testid="astra-spent">
          <strong className="text-lg tabular-nums">{formatUsd(spentUsd)}</strong>
          {cap ? <span className="text-soft tabular-nums"> of {formatUsd(cap)}</span> : null}
        </p>
        {cap ? (
          <div
            className="meter"
            role="meter"
            aria-label="Share of the monthly limit"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <span data-full={share >= 1 || undefined} style={{ transform: `scaleX(${share})` }} />
          </div>
        ) : null}
        <p className="text-sm text-soft">
          Counted here, for songs and questions together. It starts again on the 1st (UTC).
          {source === "server"
            ? " The server's budget is shared by everyone who uses its key."
            : ""}
        </p>
      </div>
      {source === "own" ? <LimitForm key={capUsd} capUsd={capUsd} /> : null}
    </section>
  );
}

function LimitForm({ capUsd }: { capUsd: number | null }) {
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAstraChange((next: number | null) => api.changeAstra({ capUsd: next }));

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const input = parseCap(formText(new FormData(event.currentTarget), "cap"));
        setProblem(input.ok ? null : input.message);
        if (input.ok) save.mutate(input.capUsd);
      }}
    >
      <div className="limit-row">
        <Field
          label="Monthly limit in dollars"
          name="cap"
          inputMode="decimal"
          autoComplete="off"
          placeholder="No limit"
          defaultValue={capUsd ?? ""}
          error={problem ?? (save.error ? failureMessage(save.error) : null)}
          hint="Astra stops before it could pass this. Leave it empty for no limit."
          onChange={() => setProblem(null)}
          data-testid="astra-cap"
        />
        <button
          type="submit"
          className="btn"
          disabled={save.isPending}
          data-testid="astra-cap-save"
        >
          {save.isPending ? "Saving…" : "Save limit"}
        </button>
      </div>
    </form>
  );
}
