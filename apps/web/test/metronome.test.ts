import { describe, expect, test } from "bun:test";
import { Metronome, planCountIn } from "../src/lib/player/metronome.ts";
import type { TimelineBeat } from "../src/lib/player/timeline.ts";

const grid = (count: number, everyMs: number, perBar = 4, startMs = 0): TimelineBeat[] =>
  Array.from({ length: count }, (_, i) => ({
    ms: startMs + i * everyMs,
    downbeat: i % perBar === 0,
  }));

class FakeSink {
  time = 0;
  clicks: { at: number; accent: boolean }[] = [];
  cancelled = 0;
  now = (): number => this.time;
  click = (at: number, accent: boolean): void => void this.clicks.push({ at, accent });
  cancel = (): void => void this.cancelled++;
  resume = (): Promise<void> => Promise.resolve();
}

/** Plays from `fromMs` for `forMs`, ticking like the player does. */
function run(beats: TimelineBeat[], fromMs: number, forMs: number, rate = 1, limit?: number) {
  const sink = new FakeSink();
  const metronome = new Metronome(sink);
  for (let elapsed = 0; elapsed <= forMs; elapsed += 20) {
    sink.time = elapsed / 1000;
    metronome.tick(beats, fromMs + elapsed * rate, rate, limit);
  }
  return sink.clicks;
}

describe("Metronome", () => {
  test("clicks once per beat, at the beat, with the first of each bar accented", () => {
    const clicks = run(grid(20, 500), 0, 2100);
    expect(clicks.slice(0, 5).map((c) => Number(c.at.toFixed(3)))).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(clicks.slice(0, 5).map((c) => c.accent)).toEqual([true, false, false, false, true]);
  });

  test("follows real, uneven beats instead of a fixed tempo", () => {
    const beats = [0, 480, 1010, 1490].map((ms, i) => ({ ms, downbeat: i === 0 }));
    expect(run(beats, 0, 1600).map((c) => Math.round(c.at * 1000))).toEqual([0, 480, 1010, 1490]);
  });

  test("at half speed the clicks are twice as far apart", () => {
    const clicks = run(grid(10, 500), 0, 2000, 0.5);
    expect(clicks[1]?.at).toBeCloseTo(1, 3);
    expect(clicks[2]?.at).toBeCloseTo(2, 3);
  });

  test("does not click on the beat where a loop ends", () => {
    const clicks = run(grid(10, 500), 0, 1000, 1, 1000);
    expect(clicks.map((c) => Math.round(c.at * 1000))).toEqual([0, 500]);
  });

  test("the first beat waits for the sound, and learns how long that takes", () => {
    const sink = new FakeSink();
    const metronome = new Metronome(sink);
    const beats = grid(12, 500);
    /** The media reports a position at once, but only sounds, and really moves, `lag` later. */
    const loopOnce = (lag: number): number => {
      const startedAt = sink.time;
      sink.clicks = [];
      metronome.begin("jump", 1000);
      for (let i = 0; i < 30; i++) {
        const elapsed = i * 0.02;
        sink.time = startedAt + elapsed;
        metronome.tick(beats, 1000 + Math.max(0, elapsed - lag) * 1000, 1);
      }
      sink.time += 0.02;
      expect(sink.clicks).toHaveLength(2);
      expect((sink.clicks[1]?.at ?? 0) - startedAt).toBeCloseTo(0.5 + lag, 3);
      return (sink.clicks[0]?.at ?? 0) - startedAt;
    };
    expect(loopOnce(0.06)).toBeCloseTo(0.045, 3);
    expect(loopOnce(0.06)).toBeCloseTo(0.06, 3);
  });

  test("after a reset the same beats sound again", () => {
    const sink = new FakeSink();
    const metronome = new Metronome(sink);
    metronome.tick(grid(4, 500), 0, 1);
    metronome.tick(grid(4, 500), 5, 1);
    expect(sink.clicks).toHaveLength(1);
    metronome.reset();
    metronome.tick(grid(4, 500), 0, 1);
    expect(sink.clicks).toHaveLength(2);
    expect(sink.cancelled).toBe(1);
  });
});

describe("planCountIn", () => {
  test("gives one bar at the song's tempo and starts the music on the next click", () => {
    const plan = planCountIn(grid(16, 500), 2000, 1);
    expect(plan.clicks.map((c) => c.atS)).toEqual([0, 0.5, 1, 1.5]);
    expect(plan.clicks[0]?.accent).toBe(true);
    expect(plan.leadS).toBeCloseTo(2, 5);
  });

  test("counts three in a waltz", () => {
    expect(planCountIn(grid(12, 400, 3), 0, 1).clicks).toHaveLength(3);
  });

  test("slows down with the playback speed", () => {
    const plan = planCountIn(grid(16, 500), 0, 0.5);
    expect(plan.clicks[1]?.atS).toBeCloseTo(1, 5);
    expect(plan.leadS).toBeCloseTo(4, 5);
  });

  test("from the middle of a beat, the next beat still falls where a click would", () => {
    const positionMs = 2200;
    const plan = planCountIn(grid(16, 500), positionMs, 1);
    const nextBeatHeardAt = plan.leadS + (2500 - positionMs) / 1000;
    expect(nextBeatHeardAt).toBeCloseTo(2, 5);
  });

  test("works without any beats", () => {
    const plan = planCountIn([], 0, 1);
    expect(plan.clicks).toHaveLength(4);
    expect(plan.leadS).toBeGreaterThan(1);
  });
});
