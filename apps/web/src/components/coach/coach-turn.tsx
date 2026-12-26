import type { AstraStatus } from "@fretsight/schema";
import type { CoachTurn } from "../../lib/coach/session.ts";
import { questionProblem } from "../../lib/coach/problems.ts";
import { changedText } from "../../lib/coach/proposal.ts";
import { barsText, capitalized } from "../../lib/coach/scope.ts";
import { formatCost } from "../../lib/money.ts";
import { useStore } from "../../lib/use-store.ts";
import { useWorkspace } from "../workspace/context.ts";
import { AstraNotice } from "./astra-notice.tsx";
import type { CoachView } from "./use-coach.ts";

interface TurnProps {
  turn: CoachTurn;
  coach: CoachView;
  status: AstraStatus | undefined;
}

export function Turn({ turn, coach, status }: TurnProps) {
  const { question, reply } = turn;
  const again = (): void => void coach.session.askAgain(turn.id);
  return (
    <li className="coach-turn" data-testid="coach-turn" data-status={turn.status}>
      <p className="coach-question">
        <span className="sr-only">You asked: </span>
        {question.text}
        {question.scope.range ? (
          <span className="coach-about"> ({barsText(question.scope.range)})</span>
        ) : null}
      </p>
      {turn.status === "thinking" ? (
        <Thinking ownAi={status?.source === "endpoint"} onStop={() => coach.session.stop()} />
      ) : null}
      {turn.status === "stopped" ? (
        <p className="text-sm text-soft">
          {status?.source === "endpoint"
            ? "Stopped."
            : "Stopped. OpenAI may still charge for this question."}{" "}
          <button type="button" className="link" onClick={again} data-testid="coach-again">
            Ask again
          </button>
        </p>
      ) : null}
      {turn.status === "failed" ? (
        <AstraNotice
          problem={questionProblem(turn.error, status)}
          onAskAgain={again}
          testId="coach-problem"
        />
      ) : null}
      {reply ? (
        <>
          {reply.proposal ? <Proposal turn={turn} coach={coach} onAskAgain={again} /> : null}
          <p className="coach-answer" data-testid="coach-answer">
            {reply.text}
          </p>
          {reply.costUsd > 0 ? (
            <p className="text-xs text-soft" data-testid="coach-cost">
              This answer cost {formatCost(reply.costUsd)}.
            </p>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

function Thinking({ ownAi, onStop }: { ownAi: boolean; onStop: () => void }) {
  return (
    <div className="coach-thinking" role="status">
      <p>
        Thinking. {ownAi ? "On your own computer this can take minutes. " : null}
        Keep playing, the answer will wait for you here.
      </p>
      <button type="button" className="btn" onClick={onStop} data-testid="coach-stop">
        Stop
      </button>
      <span className="skeleton" aria-hidden="true" />
      <span className="skeleton" aria-hidden="true" />
    </div>
  );
}

interface ProposalProps {
  turn: CoachTurn;
  coach: CoachView;
  onAskAgain: () => void;
}

/** What Astra would change in the tab, and where that stands. */
function Proposal({ turn, coach, onAskAgain }: ProposalProps) {
  const { queue, rearranging, editing } = useWorkspace();
  const thinking = useStore(coach.session.state, (state) => state.thinking);
  const proposal = turn.reply?.proposal;
  const isNextUndo = useStore(queue.state, (s) => s.nextUndo === proposal?.edits);
  const isNextRedo = useStore(queue.state, (s) => s.nextRedo === proposal?.edits);
  if (!proposal) return null;
  const previewing = coach.preview?.turnId === turn.id;

  if (turn.decision === "accepted")
    return (
      <div className="coach-proposal" data-state={isNextRedo ? "undone" : "accepted"}>
        <p data-testid="proposal-state">
          {isNextRedo ? "Taken back." : "Accepted."} {proposal.summary}
        </p>
        {isNextUndo ? (
          <button
            type="button"
            className="btn"
            disabled={rearranging}
            onClick={() => queue.undo()}
            data-testid="proposal-undo"
          >
            Undo
          </button>
        ) : isNextRedo ? (
          <button
            type="button"
            className="btn"
            disabled={rearranging}
            onClick={() => queue.redo()}
            data-testid="proposal-redo"
          >
            Put it back
          </button>
        ) : null}
      </div>
    );

  const change = coach.changeOf(turn);
  if (!change)
    return (
      <div className="coach-proposal" data-state="outdated">
        <p data-testid="proposal-state">
          {proposal.summary} This no longer fits: the tab has changed since you asked.
        </p>
        <button
          type="button"
          className="btn"
          disabled={thinking || rearranging}
          onClick={onAskAgain}
          data-testid="coach-again"
        >
          Ask again
        </button>
      </div>
    );

  const where = changedText(change.bars, barsText);
  return (
    <div className="coach-proposal" data-state={previewing ? "previewing" : "open"}>
      <p data-testid="proposal-state">
        {turn.decision === "discarded" ? "Discarded. " : null}
        {proposal.summary}
        {where ? <span className="text-soft"> {capitalized(where)}.</span> : null}
      </p>
      {previewing ? (
        <p className="text-sm">You are looking at it in the tab. Accept or discard it there.</p>
      ) : (
        <button
          type="button"
          className={`btn ${turn.decision === null && !editing ? "btn-main" : ""}`}
          disabled={rearranging}
          onClick={() => coach.open(turn)}
          data-testid="proposal-preview"
        >
          {turn.decision === "discarded" ? "Preview again" : "Preview in the tab"}
        </button>
      )}
    </div>
  );
}
