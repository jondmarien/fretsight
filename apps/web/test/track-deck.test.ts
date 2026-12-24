import type { TrackKind } from "@fretsight/schema";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { TrackDeck } from "../src/lib/player/track-deck.ts";
import type { TransportEvent } from "../src/lib/player/transport.ts";
import { FakeMedia, VirtualTime } from "./fake-media.ts";

let time: VirtualTime;
let media: Map<TrackKind, FakeMedia>;
let deck: TrackDeck;
let events: TransportEvent[];

const element = (kind: TrackKind): FakeMedia => {
  const found = media.get(kind);
  if (!found) throw new Error(`${kind} was never created`);
  return found;
};

beforeEach(async () => {
  time = new VirtualTime();
  media = new Map();
  events = [];
  deck = new TrackDeck("original", (kind) => {
    const created = new FakeMedia(time, 60);
    media.set(kind, created);
    return created;
  });
  deck.subscribe((event) => events.push(event));
  await time.advance(20);
});
afterEach(() => {
  deck.destroy();
  time.restore();
});

describe("switching tracks", () => {
  test("while playing, the new track takes over in step with the old one", async () => {
    void deck.play();
    await time.advance(3000);
    const switched = deck.select("guitarless");
    await time.advance(700);

    expect(await switched).toBe(true);
    // 70 ms lost at the start, 3630 ms played: exactly where the old track would be by now.
    expect(Math.abs(deck.positionMs - 3630)).toBeLessThanOrEqual(15);
    expect(deck.playing).toBe(true);
    expect(element("guitarless").volume).toBe(1);
    expect(element("original").paused).toBe(true);
  });

  test("the old track stays audible until the new one is ready", async () => {
    void deck.play();
    await time.advance(1000);
    void deck.select("guitar");
    await time.advance(30);
    expect(deck.kind).toBe("original");
    expect(element("original").paused).toBe(false);
    expect(element("original").volume).toBe(1);
    expect(element("guitar").volume).toBeLessThan(0.01);
  });

  test("where the volume cannot be set, as on iPhones, the new track is muted instead", async () => {
    void deck.play();
    await time.advance(1000);
    const switched = deck.select("guitar");
    Object.defineProperty(element("guitar"), "volume", { get: () => 1, set: () => undefined });
    void deck.select("instrumental");
    const again = deck.select("guitar");
    await time.advance(30);
    expect(element("guitar").muted).toBe(true);
    await time.advance(900);
    expect([await switched, await again]).toEqual([false, true]);
    expect(element("guitar").muted).toBe(false);
  });

  test("while paused, it keeps the exact position and stays paused", async () => {
    deck.seek(12_345);
    await time.advance(100);
    const switched = deck.select("instrumental");
    await time.advance(200);
    expect(await switched).toBe(true);
    expect(deck.positionMs).toBe(12_345);
    expect(deck.playing).toBe(false);
  });

  test("a pause during the switch wins", async () => {
    void deck.play();
    await time.advance(1000);
    const switched = deck.select("guitar");
    await time.advance(60);
    deck.pause();
    const at = deck.positionMs;
    await time.advance(400);
    expect(await switched).toBe(true);
    expect(deck.kind).toBe("guitar");
    expect(deck.playing).toBe(false);
    expect(deck.positionMs).toBeCloseTo(at, 0);
  });

  test("playing from somewhere else while the new track loads starts it there", async () => {
    const switched = deck.select("guitarless");
    deck.seek(20_000);
    void deck.play();
    await time.advance(1500);
    expect(await switched).toBe(true);
    expect(deck.playing).toBe(true);
    // The old track lost 65 ms to the seek and up to 100 ms to its start.
    expect(deck.positionMs).toBeGreaterThan(21_300);
    expect(deck.positionMs).toBeLessThan(21_500);
  });

  test("only the last of several quick switches counts", async () => {
    void deck.play();
    await time.advance(1000);
    const first = deck.select("guitar");
    await time.advance(20);
    const second = deck.select("instrumental");
    await time.advance(900);
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(deck.kind).toBe("instrumental");
    expect(element("guitar").paused).toBe(true);
  });

  test("does not report the swap as a pause", async () => {
    void deck.play();
    await time.advance(1000);
    events.length = 0;
    void deck.select("guitar");
    await time.advance(900);
    expect(deck.kind).toBe("guitar");
    expect(events).not.toContain("pause");
  });

  test("a track that fails to load leaves the old one playing", async () => {
    void deck.play();
    await time.advance(1000);
    const switched = deck.select("guitar").then(
      () => "ok",
      () => "failed",
    );
    element("guitar").fail();
    await time.advance(50);
    expect(await switched).toBe("failed");
    expect(deck.kind).toBe("original");
    expect(deck.playing).toBe(true);
  });
});

test("speed and volume apply to every track, with pitch kept", async () => {
  deck.setRate(0.7);
  deck.setVolume(0.4);
  void deck.select("guitar");
  await time.advance(200);
  for (const kind of ["original", "guitar"] as const) {
    expect(element(kind).playbackRate).toBe(0.7);
    expect(element(kind).preservesPitch).toBe(true);
    expect(element(kind).volume).toBe(0.4);
  }
});

test("destroy releases the files", () => {
  deck.destroy();
  expect(element("original").src).toBeNull();
});
