import { expect, test } from "bun:test";
import type { Streak } from "@fretsight/schema";
import { isMilestone, markedWeek, streakLine, streakNews } from "../src/lib/practice/streak.ts";

const streak = (parts: Partial<Streak> = {}): Streak => ({
  days: 12,
  since: "2027-02-15",
  playedToday: false,
  restDays: 2,
  comeback: null,
  best: 12,
  total: 12,
  rested: [],
  ...parts,
});

test("the line says what today means", () => {
  const lines: [Partial<Streak>, string][] = [
    [{ playedToday: true }, "Today counts. You have 2 rest days."],
    [{ playedToday: true, restDays: 0 }, "Today counts. You have no rest days."],
    [{}, "Play for a minute to make it 13, or take the day off: you have 2 rest days."],
    [{ restDays: 1 }, "Play for a minute to make it 13, or take the day off: you have 1 rest day."],
    [{ restDays: 0 }, "Play for a minute today to keep it. You have no rest days."],
    [{ days: 0 }, "Play for a minute to start a streak."],
    [
      { days: 0, comeback: { days: 24, played: 0 } },
      "Play on 3 days in a row, and your 24 days come back.",
    ],
    [
      { days: 1, comeback: { days: 24, played: 1 } },
      "2 more days in a row, and your 24 days come back.",
    ],
    [
      { days: 2, comeback: { days: 24, played: 2 } },
      "1 more day in a row, and your 24 days come back.",
    ],
  ];
  for (const [parts, line] of lines) expect(streakLine(streak(parts))).toBe(line);
});

test("milestones are a week, 30, 50, each hundred and each year", () => {
  const found = Array.from({ length: 801 }, (_, days) => days).filter(isMilestone);
  expect(found).toEqual([7, 30, 50, 100, 200, 300, 365, 400, 500, 600, 700, 730, 800]);
});

test("there is news only when today begins to count", () => {
  const open = streak({ days: 5 });
  const done = streak({ days: 6, playedToday: true });
  expect(streakNews(open, open)).toBeNull();
  expect(streakNews(done, done)).toBeNull();
  expect(streakNews(open, done)).toEqual({ text: "Day 6 of your streak.", special: false });
  expect(streakNews(done, streak({ days: 7, playedToday: true }))).toBeNull();
  expect(streakNews(done, { ...done, playedToday: false })).toBeNull();
});

test("the first day, a milestone and a way back have their own news", () => {
  const none = streak({ days: 0 });
  expect(streakNews(none, streak({ days: 1, playedToday: true }))?.text).toBe(
    "Day 1. Your streak has begun.",
  );
  expect(streakNews(streak({ days: 6 }), streak({ days: 7, playedToday: true }))).toEqual({
    text: "Day 7 of your streak.",
    special: true,
  });
  const second = streak({ days: 2, playedToday: true, comeback: { days: 24, played: 2 } });
  expect(streakNews(streak({ days: 1, comeback: { days: 24, played: 1 } }), second)).toEqual({
    text: "Day 2. 1 more day in a row, and your 24 days come back.",
    special: false,
  });
  expect(
    streakNews({ ...second, playedToday: false }, streak({ days: 27, playedToday: true })),
  ).toEqual({
    text: "Your streak is back: 27 days.",
    special: true,
  });
});

test("the week has a mark for each day", () => {
  const log = {
    days: [
      { day: "2027-02-23", ms: 60_000 },
      { day: "2027-02-24", ms: 59_999 },
      { day: "2027-02-26", ms: 600_000 },
    ],
    songs: [],
    streak: streak({ rested: ["2027-02-27", "2027-02-28"] }),
  };
  const marks = (today: string) => markedWeek(log, today).map(({ mark }) => mark);
  expect(marks("2027-03-01")).toEqual(["played", "none", "none", "played", "rest", "rest", "open"]);
  log.days.push({ day: "2027-03-01", ms: 60_000 });
  expect(marks("2027-03-01").at(-1)).toBe("played");
});
