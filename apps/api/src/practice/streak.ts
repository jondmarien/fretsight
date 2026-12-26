import {
  COMEBACK_DAYS,
  COMEBACK_MIN_DAYS,
  COMEBACK_WITHIN_DAYS,
  MAX_REST_DAYS,
  REST_DAY_EVERY,
  type Streak,
} from "@fretsight/schema";
import { dayAfter, daysBetween } from "./days.ts";

interface Run {
  days: number;
  since: string;
  restDays: number;
  /** Days played towards the next rest day. */
  towardsRest: number;
  /** Days played since the streak began or last came back. */
  steady: number;
  /** The streak before this one, while it can still come back. */
  lost: { days: number; since: string } | null;
}

const begin = (day: string, lost: Run["lost"]): Run => ({
  days: 0,
  since: day,
  restDays: MAX_REST_DAYS,
  towardsRest: 0,
  steady: 0,
  lost,
});

const canComeBack = (run: Run, missed: number): boolean =>
  run.steady >= COMEBACK_MIN_DAYS && missed <= COMEBACK_WITHIN_DAYS;

function play(run: Run): Run {
  const next = { ...run, days: run.days + 1, steady: run.steady + 1 };
  if (next.restDays < MAX_REST_DAYS && ++next.towardsRest === REST_DAY_EVERY) {
    next.restDays++;
    next.towardsRest = 0;
  }
  // Until the old streak is back there has been no day off, so these are days in a row.
  if (!next.lost || next.days < COMEBACK_DAYS) return next;
  const { days, since } = next.lost;
  return { ...begin(since, null), days: days + next.days, restDays: 0 };
}

/**
 * The streak on `today`, from every day played, oldest first. Nothing of it is stored, so a report
 * that arrives late corrects the past by itself. Rest days before `logStart` are not listed.
 */
export function streakOf(played: readonly string[], today: string, logStart: string): Streak {
  let run: Run | null = null;
  let last = "";
  let best = 0;
  const rested: string[] = [];
  const rest = (from: Run, missed: number): Run => {
    for (let i = 1; i <= missed; i++) rested.push(dayAfter(last, i));
    // A day off ends the way back, but not the streak that has begun meanwhile.
    return missed === 0 ? from : { ...from, restDays: from.restDays - missed, lost: null };
  };

  for (const day of played) {
    const missed = run ? daysBetween(last, day) - 1 : 0;
    if (!run) run = begin(day, null);
    else if (missed <= run.restDays) run = rest(run, missed);
    else run = begin(day, canComeBack(run, missed) ? run : null);
    run = play(run);
    best = Math.max(best, run.days);
    last = day;
  }

  // Today can still be played, so it is not missed.
  const missed = run ? Math.max(0, daysBetween(last, today) - 1) : 0;
  const ended = run !== null && missed > run.restDays;
  const now = run && !ended ? rest(run, missed) : null;
  const lost = run && ended && canComeBack(run, missed) ? run : now?.lost;
  return {
    days: now?.days ?? 0,
    since: now?.since ?? null,
    playedToday: last >= today,
    restDays: now?.restDays ?? MAX_REST_DAYS,
    comeback: lost ? { days: lost.days, played: now?.days ?? 0 } : null,
    best,
    total: played.length,
    rested: rested.filter((day) => day >= logStart),
  };
}
