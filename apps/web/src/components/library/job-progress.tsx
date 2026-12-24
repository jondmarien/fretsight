import type { JobView } from "@fretsight/schema";
import { STAGE_LABELS } from "../../lib/messages.ts";
import { Progress } from "../ui/progress.tsx";

/** `job` is null for the moment between a song being created and its job showing up. */
export function JobProgress({ job }: { job: JobView | null }) {
  const label = STAGE_LABELS[job?.stage ?? "queued"];
  const progress = job?.progress ?? 0;
  return (
    <div className="grid gap-1.5" data-testid="job-progress" data-stage={job?.stage ?? "queued"}>
      <p className="flex justify-between gap-4 text-sm">
        <span aria-live="polite">{label}</span>
        <span className="tabular-nums">{Math.round(progress * 100)}%</span>
      </p>
      <Progress value={progress} label={label} />
    </div>
  );
}
