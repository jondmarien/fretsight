import { clampRate } from "../../lib/player/player.ts";
import { nextSpeed, totalRounds } from "../../lib/player/trainer.ts";
import { useStore } from "../../lib/use-store.ts";
import { useWorkspace } from "../workspace/context.ts";

const percent = (rate: number): string => `${Math.round(rate * 100)}%`;

/** Which round it is and what comes next, readable from where the guitar is. */
export function TrainerStatus() {
  const { player } = useWorkspace();
  const trainer = useStore(player.state, (state) => state.trainer);
  const rate = useStore(player.state, (state) => state.rate);
  const rates = useStore(player.state, (state) => state.rates);
  if (!trainer) return null;
  const total = totalRounds(trainer.plan);
  const isDone = total !== null && trainer.round >= total;
  const next = nextSpeed(trainer, (speed) => clampRate(speed, rates));

  return (
    <div
      className="trainer-status"
      role="group"
      aria-label="Speed trainer"
      data-testid="trainer-status"
    >
      <p aria-live="polite">
        {isDone ? (
          <strong>All rounds done</strong>
        ) : (
          <strong>
            Round {trainer.round + 1}
            {total === null ? "" : ` of ${total}`}
          </strong>
        )}
        <span>
          {" "}
          at {percent(rate)}
          {next === null ? "" : `, then ${percent(next)}`}
        </span>
      </p>
      <button
        type="button"
        className="btn"
        onClick={() => player.stopTrainer()}
        data-testid="trainer-stop"
      >
        Stop
      </button>
    </div>
  );
}
