import { describe, expect, test } from "bun:test";
import { StreakSchema } from "@fretsight/schema";
import { dayAfter } from "../src/practice/days.ts";
import { streakOf } from "../src/practice/streak.ts";

const START = "2027-01-01";

/**
 * `x` = played, `.` = not. The last sign is today, and `2027-01-01` is the first.
 * So "xx." was played on two days, and today is still open.
 */
function after(pattern: string) {
  const signs = pattern.replaceAll(" ", "").split("");
  const played = signs.flatMap((sign, i) => (sign === "x" ? [dayAfter(START, i)] : []));
  const today = dayAfter(START, signs.length - 1);
  return StreakSchema.parse(streakOf(played, today, START));
}
const x = (days: number): string => "x".repeat(days);
const off = (days: number): string => ".".repeat(days);

test("nothing played is no streak", () => {
  expect(streakOf([], START, START)).toEqual({
    days: 0,
    since: null,
    playedToday: false,
    restDays: 2,
    comeback: null,
    best: 0,
    total: 0,
    rested: [],
  });
});

test("each day played adds one, and today is not missed before it is over", () => {
  expect(after("x")).toMatchObject({ days: 1, since: START, playedToday: true, restDays: 2 });
  expect(after("xxx")).toMatchObject({ days: 3, playedToday: true, best: 3, total: 3 });
  expect(after("xxx.")).toMatchObject({ days: 3, playedToday: false, restDays: 2, rested: [] });
});

describe("rest days", () => {
  test("keep the streak and add nothing", () => {
    expect(after("xx..")).toMatchObject({ days: 2, restDays: 1, rested: ["2027-01-03"] });
    expect(after("xx...")).toMatchObject({ days: 2, restDays: 0 });
    expect(after("xx..x")).toMatchObject({ days: 3, since: START, restDays: 0 });
  });

  test("run out: the third one ends it", () => {
    expect(after("xx....")).toMatchObject({ days: 0, since: null, restDays: 2, rested: [] });
    expect(after("xx...x")).toMatchObject({ days: 1, since: "2027-01-06", best: 2, total: 3 });
    expect(after("xx.x.x.")).toMatchObject({ days: 4, restDays: 0 });
    expect(after("xx.x.x..")).toMatchObject({ days: 0 });
  });

  test("one comes back after five days played, and never more than two", () => {
    expect(after(`x.${x(4)}`)).toMatchObject({ days: 5, restDays: 1 });
    expect(after(`x.${x(5)}`)).toMatchObject({ days: 6, restDays: 2 });
    expect(after(`x..${x(9)}`)).toMatchObject({ restDays: 1 });
    expect(after(`x..${x(10)}`)).toMatchObject({ restDays: 2 });
    expect(after(x(40))).toMatchObject({ days: 40, restDays: 2 });
    // Days played while both are there are not saved up.
    expect(after(`${x(20)}..${x(4)}`)).toMatchObject({ days: 24, restDays: 0 });
  });

  test("another one does not cost the days played towards the next", () => {
    expect(after("x.xxx.xx")).toMatchObject({ days: 6, restDays: 1 });
  });
});

describe("coming back", () => {
  test("three days in a row bring a streak back, and count too", () => {
    expect(after(`${x(8)}${off(4)}`)).toMatchObject({ days: 0, comeback: { days: 8, played: 0 } });
    expect(after(`${x(8)}${off(4)}x`)).toMatchObject({ days: 1, comeback: { days: 8, played: 1 } });
    expect(after(`${x(8)}${off(4)}xx.`)).toMatchObject({
      days: 2,
      comeback: { days: 8, played: 2 },
    });
    expect(after(`${x(8)}${off(4)}xxx`)).toEqual({
      days: 11,
      since: START,
      playedToday: true,
      restDays: 0,
      comeback: null,
      best: 11,
      total: 11,
      rested: [],
    });
  });

  test("a day off in between ends the offer, not the new streak", () => {
    expect(after(`${x(8)}${off(4)}xx..`)).toMatchObject({ days: 2, comeback: null, restDays: 1 });
    expect(after(`${x(8)}${off(4)}xx.xxx`)).toMatchObject({ days: 5, comeback: null, best: 8 });
  });

  test("works for up to seven missed days", () => {
    // The last sign is today, which can still be the first of the three.
    expect(after(`${x(8)}${off(7)}.`)).toMatchObject({ comeback: { days: 8, played: 0 } });
    expect(after(`${x(8)}${off(8)}.`)).toMatchObject({ days: 0, comeback: null });
    expect(after(`${x(8)}${off(7)}xxx`)).toMatchObject({ days: 11 });
    expect(after(`${x(8)}${off(8)}xxx`)).toMatchObject({ days: 3, best: 8, total: 11 });
  });

  test("needs seven days since the streak began or last came back", () => {
    expect(after(`${x(6)}${off(4)}`)).toMatchObject({ days: 0, comeback: null });
    expect(after(`${x(7)}${off(4)}`)).toMatchObject({ comeback: { days: 7 } });
    // Otherwise three days in ten would be a streak for ever.
    const back = `${x(8)}${off(4)}xxx`;
    expect(after(`${back}${off(2)}`)).toMatchObject({ days: 0, comeback: null });
    expect(after(`${back}${x(6)}${off(3)}`)).toMatchObject({ days: 0, comeback: null });
    expect(after(`${back}${x(7)}${off(3)}`)).toMatchObject({ comeback: { days: 18, played: 0 } });
  });

  test("leaves no rest days until one is earned", () => {
    const back = `${x(8)}${off(4)}xxx`;
    expect(after(`${back}${x(4)}`)).toMatchObject({ days: 15, restDays: 0 });
    expect(after(`${back}${x(5)}`)).toMatchObject({ days: 16, restDays: 1 });
  });
});

test("the best streak is remembered, and every day counts in all", () => {
  expect(after(`${x(9)}${off(12)}xx`)).toMatchObject({ days: 2, best: 9, total: 11 });
});

test("days are those of the calendar, over leap days and new years", () => {
  expect(streakOf(["2028-02-28", "2028-02-29", "2028-03-01"], "2028-03-01", START)).toMatchObject({
    days: 3,
    restDays: 2,
  });
  expect(streakOf(["2027-12-31", "2028-01-01"], "2028-01-02", START)).toMatchObject({ days: 2 });
});

test("a day ahead, from before a flight to the west, counts as today", () => {
  expect(streakOf(["2027-01-01", "2027-01-02"], "2027-01-01", START)).toMatchObject({
    days: 2,
    playedToday: true,
  });
});

test("only rest days within the log are listed", () => {
  const { rested } = streakOf(
    ["2027-01-01", "2027-01-03", "2027-01-05"],
    "2027-01-05",
    "2027-01-03",
  );
  expect(rested).toEqual(["2027-01-04"]);
});
