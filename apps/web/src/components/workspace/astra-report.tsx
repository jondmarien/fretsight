import type { AstraRun } from "@fretsight/schema";
import { formatCost } from "../../lib/money.ts";

/** Tips for playing this song, and what Astra did and cost when it was worked out. */
export function AstraReport({ run }: { run: AstraRun }) {
  const { outcome, tips, costUsd } = run;
  const cost = costUsd > 0 ? ` That cost ${formatCost(costUsd)}.` : "";
  return (
    <section className="mb-6 grid gap-3" aria-label="Plucky" data-testid="astra-report">
      {tips.length > 0 ? (
        <>
          <h3 className="font-semibold">Tips for playing it</h3>
          <ul className="grid list-disc gap-1.5 pl-5" data-testid="astra-tips">
            {tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="text-sm text-soft" data-testid="astra-outcome">
        {outcome === "used"
          ? `Plucky went over the chords and notes of this song.${cost}`
          : outcome === "failed"
            ? `Plucky gave no usable answer for this song, so the tab comes from the recording alone.${cost}`
            : "The monthly limit for Plucky was reached, so the tab comes from the recording alone."}
      </p>
    </section>
  );
}
