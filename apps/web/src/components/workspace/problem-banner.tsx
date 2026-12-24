import { failureMessage } from "../../lib/messages.ts";
import { useStore } from "../../lib/use-store.ts";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace } from "./context.ts";

/** Says what happened to an edit that did not go through, and what can be done about it. */
export function ProblemBanner() {
  const { queue } = useWorkspace();
  const problem = useStore(queue.state, (state) => state.problem);
  if (!problem) return null;

  const [message, retry, drop] =
    problem.kind === "conflict"
      ? [
          "This song was changed somewhere else, so your last edit was not saved. You are now looking at the newest version.",
          "Make my edit again",
          "Leave it",
        ]
      : problem.kind === "unsaved"
        ? [`Not saved yet. ${failureMessage(problem.error)}`, "Try again", "Undo my edits"]
        : [problem.message, null, "OK"];

  return (
    <Problem testId="edit-problem">
      <p className="min-w-0 flex-1 basis-64">{message}</p>
      <span className="flex gap-2">
        {retry ? (
          <button
            type="button"
            className="btn btn-main"
            onClick={() => queue.retry()}
            data-testid="edit-retry"
          >
            {retry}
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          onClick={() => queue.dismiss()}
          data-testid="edit-dismiss"
        >
          {drop}
        </button>
      </span>
    </Problem>
  );
}
