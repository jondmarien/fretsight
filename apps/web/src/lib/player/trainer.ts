/** How the speed of a loop changes by itself. Speeds are in percent of the recording's own. */
export type TrainerPlan =
  | { kind: "build"; from: number; to: number; step: number; rounds: number }
  | { kind: "alternate"; slow: number; fast: number; rounds: number };

export interface Training {
  plan: TrainerPlan;
  /** Rounds played to the end, so the one that is playing is the next. */
  round: number;
}

/** The speed of a round, counted from 0, as a share like the player's. */
export function speedAt(plan: TrainerPlan, round: number): number {
  const steps = Math.floor(round / plan.rounds);
  if (plan.kind === "alternate") return (steps % 2 === 0 ? plan.slow : plan.fast) / 100;
  return Math.min(plan.to, plan.from + steps * plan.step) / 100;
}

/** Rounds until the last speed has had its turn. Null when it goes on until it is stopped. */
export function totalRounds(plan: TrainerPlan): number | null {
  if (plan.kind === "alternate") return null;
  return (Math.ceil((plan.to - plan.from) / plan.step) + 1) * plan.rounds;
}

/**
 * The next speed that will really be another one, or null when there is none. `play` is what the
 * source makes of a speed, because YouTube only has a few.
 */
export function nextSpeed(
  { plan, round }: Training,
  play: (rate: number) => number = (rate) => rate,
): number | null {
  const now = play(speedAt(plan, round));
  const last = totalRounds(plan) ?? round + 2 * plan.rounds;
  for (let next = round + 1; next < last; next++) {
    const speed = play(speedAt(plan, next));
    if (speed !== now) return speed;
  }
  return null;
}
