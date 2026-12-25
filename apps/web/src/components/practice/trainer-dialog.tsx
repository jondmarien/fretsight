import { useState } from "react";
import { formatPractice } from "../../lib/format.ts";
import { type BarRange, rangeTimes } from "../../lib/player/loop.ts";
import { clampRate, MAX_RATE, MIN_RATE } from "../../lib/player/player.ts";
import { tempoAt } from "../../lib/player/tempo.ts";
import { speedAt, totalRounds, type TrainerPlan } from "../../lib/player/trainer.ts";
import { barsName } from "../../lib/practice/place.ts";
import { savedPlans, savePlans, trainingMs } from "../../lib/practice/saved-plans.ts";
import { useStore } from "../../lib/use-store.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Stepper } from "../ui/stepper.tsx";
import { useWorkspace } from "../workspace/context.ts";

const MIN = MIN_RATE * 100;
const MAX = MAX_RATE * 100;
const STEP = 5;

/** Sets up how the loop changes its own speed, and starts it. */
export function TrainerDialog({ loop, onClose }: { loop: BarRange; onClose: () => void }) {
  const { player, song, timeline } = useWorkspace();
  const rates = useStore(player.state, (state) => state.rates);
  const [plans, setPlans] = useState(savedPlans);
  const plan: TrainerPlan = plans[plans.kind];
  const { build, alternate } = plans;

  const speed = (percent: number): string =>
    `${percent}% (${tempoAt(song.tempoBpm, percent / 100).bpm})`;
  const change = (next: TrainerPlan): void => setPlans({ ...plans, [next.kind]: next });
  const range = rangeTimes(timeline.bars, loop);
  const total = totalRounds(plan);
  const lengthMs =
    range &&
    trainingMs(range.endMs - range.startMs, total, (round) =>
      clampRate(speedAt(plan, round), rates),
    );

  return (
    <Dialog title="Speed trainer" onClose={onClose} testId="trainer-dialog">
      <form
        className="trainer-form"
        onSubmit={(event) => {
          event.preventDefault();
          savePlans(plans);
          player.startTrainer(plan);
          // Pressing Start is the wish to play, so there is no second button to find.
          void player.play();
          onClose();
        }}
      >
        <p className="text-soft">
          Plays {barsName(loop)} again and again and changes the speed for you. Speeds are in
          percent, with beats a minute in brackets.
        </p>
        <div className="segments" role="group" aria-label="How">
          {(["build", "alternate"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={plans.kind === kind}
              onClick={() => setPlans({ ...plans, kind })}
              data-testid={`trainer-${kind}`}
            >
              {kind === "build" ? "Speed up" : "Slow and fast"}
            </button>
          ))}
        </div>
        {plan.kind === "build" ? (
          <>
            <Stepper
              label="From"
              value={build.from}
              min={MIN}
              max={build.to - STEP}
              step={STEP}
              format={speed}
              onChange={(from) => change({ ...build, from })}
              testId="trainer-from"
            />
            <Stepper
              label="To"
              value={build.to}
              min={build.from + STEP}
              max={MAX}
              step={STEP}
              format={speed}
              onChange={(to) => change({ ...build, to })}
              testId="trainer-to"
            />
            <Stepper
              label="Faster by"
              value={build.step}
              min={1}
              max={25}
              format={(value) => `${value}%`}
              onChange={(step) => change({ ...build, step })}
              testId="trainer-step"
            />
          </>
        ) : (
          <>
            <Stepper
              label="Slow"
              value={alternate.slow}
              min={MIN}
              max={alternate.fast - STEP}
              step={STEP}
              format={speed}
              onChange={(slow) => change({ ...alternate, slow })}
              testId="trainer-slow"
            />
            <Stepper
              label="Fast"
              value={alternate.fast}
              min={alternate.slow + STEP}
              max={MAX}
              step={STEP}
              format={speed}
              onChange={(fast) => change({ ...alternate, fast })}
              testId="trainer-fast"
            />
          </>
        )}
        <Stepper
          label="Rounds at each speed"
          value={plan.rounds}
          min={1}
          max={10}
          onChange={(rounds) => change({ ...plan, rounds })}
          testId="trainer-rounds"
        />
        <p className="text-sm text-soft" data-testid="trainer-summary">
          {total !== null && lengthMs !== null
            ? `${total} rounds, about ${formatPractice(lengthMs)}. After that it stays at ${build.to}%.`
            : "It goes on until you stop it."}{" "}
          Switch on Count-in to hear each new speed first.
          {rates ? " YouTube only has a few speeds, so it plays the nearest one." : ""}
        </p>
        <button type="submit" className="btn btn-main" data-testid="trainer-start">
          Start
        </button>
      </form>
    </Dialog>
  );
}
