import type { AstraStatus } from "@fretsight/schema";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { astraQuery } from "../../lib/api/queries.ts";
import { keyProblem } from "../../lib/coach/problems.ts";
import { DEMO } from "../../lib/demo.ts";
import type { CoachScope } from "../../lib/coach/scope.ts";
import { suggestedQuestions } from "../../lib/coach/suggestions.ts";
import { failureMessage } from "../../lib/messages.ts";
import { formatUsd } from "../../lib/money.ts";
import type { BarRange } from "../../lib/player/loop.ts";
import { useStore } from "../../lib/use-store.ts";
import { CloseIcon } from "../ui/icons.tsx";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace } from "../workspace/context.ts";
import { AstraNotice } from "./astra-notice.tsx";
import { CoachComposer } from "./coach-composer.tsx";
import { Turn } from "./coach-turn.tsx";
import type { CoachView } from "./use-coach.ts";
import { ScopePicker } from "./scope-picker.tsx";
import { useScope } from "./use-scope.ts";

interface CoachPanelProps {
  coach: CoachView;
  /** The bar that was being edited when the panel was opened. */
  picked: BarRange | null;
  onClose: () => void;
}

/** Sits beside the tab, or below it on small screens. It never lies on top of anything. */
export function CoachPanel({ coach, picked, onClose }: CoachPanelProps) {
  const { data: status, error, refetch } = useQuery(astraQuery);
  const scope = useScope(picked);
  const canAsk = status !== undefined && status.source !== "none";
  return (
    <section
      className="coach"
      id="coach"
      aria-label="Coach"
      data-testid="coach"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="coach-header">
        <h2>Coach</h2>
        {canAsk ? (
          <ScopePicker scope={scope.scope} choices={scope.choices} onChange={scope.choose} />
        ) : null}
        <button
          type="button"
          className="btn btn-quiet btn-square"
          aria-label="Close the coach"
          title="Close (Esc)"
          onClick={onClose}
          data-testid="coach-close"
        >
          <CloseIcon />
        </button>
      </header>
      {status?.source === "none" ? (
        <p className="coach-off" data-testid="coach-off">
          {DEMO ? (
            "In your own copy, Plucky can explain this song and rewrite parts of the tab for you. That needs an AI key of your own."
          ) : (
            <>
              Plucky can explain this song and rewrite parts of the tab for you, once you choose the
              AI that answers.{" "}
              <Link to="/settings" className="link">
                Set it up in Settings
              </Link>
            </>
          )}
        </p>
      ) : status ? (
        <Conversation coach={coach} scope={scope.scope} status={status} />
      ) : error ? (
        <Problem>
          <p className="min-w-0 flex-1">{failureMessage(error)}</p>
          <button type="button" className="btn" onClick={() => void refetch()}>
            Try again
          </button>
        </Problem>
      ) : (
        <div className="skeleton h-24" role="status" aria-label="Loading" />
      )}
    </section>
  );
}

interface ConversationProps {
  coach: CoachView;
  scope: CoachScope;
  status: AstraStatus;
}

function Conversation({ coach, scope, status }: ConversationProps) {
  const { song, arrangement, rearranging } = useWorkspace();
  const { session } = coach;
  const turns = useStore(session.state, (state) => state.turns);
  const thinking = useStore(session.state, (state) => state.thinking);
  const list = useRef<HTMLOListElement>(null);
  const last = turns.at(-1);
  const isWaiting = thinking || rearranging;

  // Shows the question at the top of what is new, so that a long answer is read from its start.
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "start" });
  }, [last?.id, last?.status]);

  const ask = (text: string): void => void session.ask({ text, scope, arrangement });
  const answeredWithProblem = last?.status === "failed";
  return (
    <>
      <div className="coach-talk" role="log" aria-label="Questions and answers">
        {turns.length === 0 ? (
          <Suggestions
            questions={suggestedQuestions(song, arrangement, scope.range)}
            disabled={isWaiting}
            onAsk={ask}
          />
        ) : (
          <ol ref={list}>
            {turns.map((turn) => (
              <Turn key={turn.id} turn={turn} coach={coach} status={status} />
            ))}
          </ol>
        )}
      </div>
      {status.problem && !answeredWithProblem ? (
        <AstraNotice problem={keyProblem(status.problem, status)} testId="coach-key-problem" />
      ) : null}
      <CoachComposer
        onAsk={ask}
        blocked={rearranging ? "You can ask again as soon as the new arrangement is ready." : null}
        thinking={thinking}
      />
      <p className="coach-spent" data-testid="coach-spent">
        {status.source === "endpoint"
          ? `${status.endpoint?.model ?? "Your own AI"} answers, at the address you set.`
          : `Your key pays. ${formatUsd(status.spentUsd)} used this month.`}
      </p>
    </>
  );
}

interface SuggestionsProps {
  questions: string[];
  disabled: boolean;
  onAsk: (question: string) => void;
}

function Suggestions({ questions, disabled, onAsk }: SuggestionsProps) {
  return (
    <div className="grid gap-3">
      <p className="text-sm text-soft">
        Ask about this song, or ask for a change. You see every change in the tab before you decide.
      </p>
      <ul className="coach-suggestions">
        {questions.map((question) => (
          <li key={question}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onAsk(question)}
              data-testid="coach-suggestion"
            >
              {question}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
