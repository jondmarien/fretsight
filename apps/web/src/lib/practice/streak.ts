import { COMEBACK_DAYS, type PracticeLog, type Streak, STREAK_DAY_MS } from "@fretsight/schema";
import { lastDays } from "./days.ts";

const HIDDEN_KEY = "fretsight-streak-hidden";
const YEAR = 365;

const countOf = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;
export const daysText = (days: number): string => countOf(days, "day");
const restText = (left: number): string =>
  left === 0 ? "no rest days" : countOf(left, "rest day");

/** What today means for the streak. It says what can be done, and never what was lost. */
export function streakLine({ days, playedToday, restDays, comeback }: Streak): string {
  if (comeback) {
    const back = `and your ${daysText(comeback.days)} come back.`;
    return comeback.played === 0
      ? `Play on ${COMEBACK_DAYS} days in a row, ${back}`
      : `${countOf(COMEBACK_DAYS - comeback.played, "more day")} in a row, ${back}`;
  }
  if (days === 0) return "Play for a minute to start a streak.";
  if (playedToday) return `Today counts. You have ${restText(restDays)}.`;
  return restDays === 0
    ? "Play for a minute today to keep it. You have no rest days."
    : `Play for a minute to make it ${days + 1}, or take the day off: you have ${restText(restDays)}.`;
}

export const isMilestone = (days: number): boolean =>
  [7, 30, 50].includes(days) || (days > 0 && (days % 100 === 0 || days % YEAR === 0));

export interface StreakNews {
  text: string;
  /** Something to show around, not just another day. */
  special: boolean;
}

/** What to say once today counts, or null when it does not yet or did before. */
export function streakNews(before: Streak, now: Streak): StreakNews | null {
  if (before.playedToday || !now.playedToday || now.days === 0) return null;
  if (before.comeback && now.days > before.comeback.days)
    return { text: `Your streak is back: ${daysText(now.days)}.`, special: true };
  if (now.comeback) return { text: `Day ${now.days}. ${streakLine(now)}`, special: false };
  if (now.days === 1) return { text: "Day 1. Your streak has begun.", special: false };
  return { text: `Day ${now.days} of your streak.`, special: isMilestone(now.days) };
}

/** `open` is today, before it counts. */
export type Mark = "played" | "rest" | "none" | "open";
export interface MarkedDay {
  day: string;
  mark: Mark;
}

/** The last 7 days, oldest first. */
export function markedWeek({ days, streak }: PracticeLog, today: string): MarkedDay[] {
  const played = new Set(days.filter(({ ms }) => ms >= STREAK_DAY_MS).map(({ day }) => day));
  const rested = new Set(streak.rested);
  return lastDays(today, 7).map((day) => ({
    day,
    mark: played.has(day) ? "played" : day === today ? "open" : rested.has(day) ? "rest" : "none",
  }));
}

export function isStreakHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function hideStreak(hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(HIDDEN_KEY, "1");
    else localStorage.removeItem(HIDDEN_KEY);
  } catch {
    // Without storage it is back with the next page.
  }
}
