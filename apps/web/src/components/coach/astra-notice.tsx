import { Link } from "@tanstack/react-router";
import type { AstraProblem } from "../../lib/coach/problems.ts";
import { Problem } from "../ui/screens.tsx";

interface AstraNoticeProps {
  problem: AstraProblem;
  /** Leave it out where there is nothing to ask again. */
  onAskAgain?: () => void;
  testId: string;
}

/** What went wrong with Astra, and the one thing that helps most. */
export function AstraNotice({ problem, onAskAgain, testId }: AstraNoticeProps) {
  return (
    <Problem testId={testId}>
      <p className="min-w-0 flex-1 basis-48">{problem.message}</p>
      {problem.next === "settings" ? (
        <Link to="/settings" className="btn">
          Open Settings
        </Link>
      ) : problem.next === "ask-again" && onAskAgain ? (
        <button type="button" className="btn" onClick={onAskAgain} data-testid="coach-again">
          Ask again
        </button>
      ) : null}
    </Problem>
  );
}
