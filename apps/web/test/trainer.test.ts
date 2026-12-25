import { expect, test } from "bun:test";
import { clampRate } from "../src/lib/player/player.ts";
import { nextSpeed, speedAt, totalRounds, type TrainerPlan } from "../src/lib/player/trainer.ts";

const build: TrainerPlan = { kind: "build", from: 60, to: 100, step: 5, rounds: 2 };
const alternate: TrainerPlan = { kind: "alternate", slow: 60, fast: 100, rounds: 2 };
const speeds = (plan: TrainerPlan, count: number) =>
  Array.from({ length: count }, (_, round) => speedAt(plan, round));

test("speeding up plays every speed its number of rounds, and stays at the last", () => {
  expect(speeds(build, 5)).toEqual([0.6, 0.6, 0.65, 0.65, 0.7]);
  expect(totalRounds(build)).toBe(18);
  expect(speedAt(build, 17)).toBe(1);
  expect(speedAt(build, 500)).toBe(1);
});

test("a step that does not fit ends exactly at the target", () => {
  const plan: TrainerPlan = { kind: "build", from: 70, to: 95, step: 10, rounds: 1 };
  expect(speeds(plan, 5)).toEqual([0.7, 0.8, 0.9, 0.95, 0.95]);
  expect(totalRounds(plan)).toBe(4);
});

test("slow and fast take turns for as long as you like", () => {
  expect(speeds(alternate, 6)).toEqual([0.6, 0.6, 1, 1, 0.6, 0.6]);
  expect(totalRounds(alternate)).toBeNull();
});

test("the next speed is the next one that differs, also for a source with few speeds", () => {
  expect(nextSpeed({ plan: build, round: 0 })).toBe(0.65);
  expect(nextSpeed({ plan: build, round: 1 })).toBe(0.65);
  expect(nextSpeed({ plan: build, round: 16 })).toBeNull();
  expect(nextSpeed({ plan: build, round: 99 })).toBeNull();
  expect(nextSpeed({ plan: alternate, round: 3 })).toBe(0.6);
  const youtube = (rate: number) => clampRate(rate, [0.25, 0.5, 0.75, 1, 1.25]);
  expect(nextSpeed({ plan: build, round: 0 }, youtube)).toBe(0.75);
  const close: TrainerPlan = { kind: "alternate", slow: 95, fast: 100, rounds: 1 };
  expect(nextSpeed({ plan: close, round: 0 }, youtube)).toBeNull();
});
