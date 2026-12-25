import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { PracticePlace, PracticeReport } from "@fretsight/schema";
import { RequestError } from "../src/lib/api/errors.ts";
import type { BarRange } from "../src/lib/player/loop.ts";
import type { Player } from "../src/lib/player/player.ts";
import { placeText, worthResuming } from "../src/lib/practice/place.ts";
import { PracticeSession } from "../src/lib/practice/session.ts";
import { createStore } from "../src/lib/store.ts";
import { settle } from "./fake-media.ts";

const bars = Array.from({ length: 10 }, (_, i) => ({ startMs: i * 2000, endMs: (i + 1) * 2000 }));
const START: PracticePlace = { positionMs: 0, rate: 1, loop: null };
const HARD_PART: PracticePlace = {
  positionMs: 9000,
  rate: 0.75,
  loop: { startBar: 3, endBar: 6 },
};

/** Just what a practice session needs of a player. */
class FakePlayer {
  readonly state = createStore({
    playing: false,
    counting: null as number | null,
    durationMs: 20_000,
    rate: 1,
    loop: null as BarRange | null,
  });
  readonly timeline = { bars, beats: [] };
  positionMs = 0;
  /** Still loading: it was told to play, but nothing is heard. */
  silent = false;
  setLoop = (loop: BarRange | null) => this.state.patch({ loop });
  setRate = (rate: number) => this.state.patch({ rate });
  seek = (ms: number) => void (this.positionMs = ms);
  play = () => this.state.patch({ playing: true });
  pause = () => this.state.patch({ playing: false });
  get place(): PracticePlace {
    const { rate, loop } = this.state.get();
    return { positionMs: this.positionMs, rate, loop };
  }
}

let nowMs: number;
let day: string;
let sent: (PracticeReport & { leaving: boolean })[];
let answer: () => Promise<void>;
let session: PracticeSession;
let player: FakePlayer;
let detach: () => void;

const attach = (next: FakePlayer) => session.attach(next as unknown as Player);
async function pass(ms: number): Promise<void> {
  for (let done = 0; done < ms; done += 500) {
    nowMs += 500;
    // Only that the music moves matters here, not how far.
    if (player.state.get().playing && !player.silent) player.positionMs += 0.001;
    jest.advanceTimersByTime(500);
    await settle();
  }
}
/** Plays, and waits until the pause counts as one. */
async function playFor(ms: number): Promise<void> {
  player.play();
  await pass(ms);
  player.pause();
  await pass(1000);
}
const playedMs = () => sent.reduce((sum, { played }) => sum + (played?.ms ?? 0), 0);

beforeEach(() => {
  jest.useFakeTimers();
  nowMs = 1000;
  day = "2026-12-25";
  sent = [];
  answer = () => Promise.resolve();
  session = new PracticeSession({
    send: (report, leaving) => {
      sent.push({ ...report, leaving });
      return answer();
    },
    now: () => nowMs,
    today: () => day,
  });
  player = new FakePlayer();
  detach = attach(player);
});
afterEach(() => {
  detach();
  jest.useRealTimers();
});

describe("time", () => {
  test("counts while it plays, and is sent every half a minute and after a pause", async () => {
    player.play();
    await pass(30_000);
    expect(sent).toHaveLength(1);
    player.positionMs = 8000;
    await pass(10_000);
    player.pause();
    await pass(20_000);
    expect(sent.map(({ played }) => played)).toMatchObject([
      { day, ms: 30_000 },
      { day, ms: 10_000 },
    ]);
    expect(sent[1]?.place.positionMs).toBe(8000);
  });

  test("a short look at a song is not practice", async () => {
    await playFor(4000);
    hidePage();
    expect(sent).toEqual([]);
    await playFor(2000);
    expect(playedMs()).toBe(6000);
  });

  test("one report does not lead to the next", async () => {
    // As in real life, where the clock moves on until the answer comes.
    answer = () => {
      nowMs += 20;
      return Promise.resolve();
    };
    player.play();
    await pass(30_500);
    expect(sent).toHaveLength(1);
  });

  test("waiting for the recording to load is not practice, not even in the middle", async () => {
    player.silent = true;
    player.play();
    await pass(8000);
    player.silent = false;
    await pass(6000);
    player.silent = true;
    await pass(4000);
    player.pause();
    await pass(1000);
    expect(playedMs()).toBe(6000);
  });

  test("a count-in counts, and the moment between two rounds is not a pause", async () => {
    player.play();
    await pass(6000);
    player.state.patch({ playing: false });
    await pass(500);
    player.state.patch({ counting: 1 });
    await pass(2000);
    player.state.patch({ counting: null, playing: true });
    await pass(1500);
    expect(sent).toEqual([]);
    player.pause();
    await pass(1000);
    expect(sent).toHaveLength(1);
    expect(playedMs()).toBe(9500);
  });

  test("a computer that slept while it played adds a minute at most", async () => {
    player.play();
    await pass(6000);
    nowMs += 8 * 3_600_000;
    await pass(1000);
    player.pause();
    await pass(1000);
    expect(playedMs()).toBeGreaterThan(6000);
    expect(playedMs()).toBeLessThan(75_000);
  });

  test("around midnight, each day gets its own", async () => {
    player.play();
    await pass(30_000);
    day = "2026-12-26";
    await pass(30_000);
    expect(sent.map(({ played }) => played?.day)).toEqual(["2026-12-25", "2026-12-26"]);
  });
});

describe("when the server does not answer", () => {
  const offline = () => Promise.reject(new RequestError("offline", 0, "No answer"));

  /** What a server adds up that counts every report once. */
  const counted = () => {
    const reports = new Map(sent.flatMap(({ played }) => (played ? [[played.id, played]] : [])));
    return [...reports.values()].reduce<Record<string, number>>(
      (days, { day: on, ms }) => ({ ...days, [on]: (days[on] ?? 0) + ms }),
      {},
    );
  };

  test("the time waits and arrives day by day, in reports that never change", async () => {
    answer = offline;
    player.play();
    await pass(60_000);
    day = "2026-12-26";
    await pass(60_000);
    const [first] = sent;
    // It is not known whether the first one arrived, so it is the same again.
    expect(sent.every(({ played }) => played?.id === first?.played?.id)).toBe(true);
    expect(sent.every(({ played }) => played?.ms === first?.played?.ms)).toBe(true);
    answer = () => Promise.resolve();
    await pass(30_000);
    expect(counted()).toEqual({ "2026-12-25": 60_000, "2026-12-26": 90_000 });
    await pass(30_000);
    expect(counted()).toEqual({ "2026-12-25": 60_000, "2026-12-26": 120_000 });
  });

  test("a report whose answer got lost is sent again as it was", async () => {
    answer = offline;
    await playFor(10_000);
    answer = () => Promise.resolve();
    await playFor(7000);
    expect(counted()).toEqual({ "2026-12-25": 17_000 });
    expect(sent.map(({ played }) => played?.ms)).toEqual([10_000, 10_000, 7000]);
    expect(sent[1]?.played?.id).toBe(sent[0]?.played?.id as string);
  });

  test("the newest time goes first when the page may be gone", async () => {
    answer = offline;
    await playFor(10_000);
    player.play();
    await pass(6000);
    session.report(true);
    expect(sent.at(-1)).toMatchObject({ played: { ms: 6000 }, leaving: true });
  });

  test("what it refuses for good is dropped and does not block the rest", async () => {
    answer = () => Promise.reject(new RequestError("invalid_request", 400, "Too old"));
    await playFor(10_000);
    sent = [];
    answer = () => Promise.resolve();
    await playFor(7000);
    expect(playedMs()).toBe(7000);
  });
});

describe("the place", () => {
  test("is sent again after a move without playing, but not when nothing happened", async () => {
    player.positionMs = 8000;
    await playFor(10_000);
    expect(sent).toHaveLength(1);
    session.report(true);
    expect(sent).toHaveLength(1);
    session.startOver();
    session.report(true);
    expect(sent[1]).toEqual({ place: START, played: null, leaving: true });
  });

  test("at the end of the song it is the start", async () => {
    player.play();
    await pass(10_000);
    player.positionMs = 19_800;
    player.pause();
    await pass(1000);
    expect(sent[0]?.place).toEqual(START);
  });

  test("is sent when the song is left, from the player that is still there", async () => {
    player.play();
    await pass(10_000);
    player.positionMs = 10_000;
    detach();
    expect(sent).toMatchObject([
      { place: { positionMs: 10_000 }, played: { ms: 10_000 }, leaving: true },
    ]);
    await pass(60_000);
    expect(sent).toHaveLength(1);
  });

  test("goes over to a new player, which does not overwrite it", async () => {
    player.play();
    await pass(10_000);
    session.resume(null);
    player.setLoop(HARD_PART.loop);
    player.setRate(HARD_PART.rate);
    player.positionMs = HARD_PART.positionMs;
    detach();
    player = new FakePlayer();
    detach = attach(player);
    expect(player.place).toEqual(HARD_PART);
    session.report(true);
    expect(sent.at(-1)?.place).toEqual(HARD_PART);
  });
});

describe("going back to it", () => {
  test("sets loop, speed and position, silently, and can be undone", () => {
    session.resume(HARD_PART);
    expect(player.place).toEqual(HARD_PART);
    expect(player.state.get().playing).toBe(false);
    expect(session.resumed.get().place).toEqual(HARD_PART);
    session.startOver();
    expect(player.place).toEqual(START);
    expect(session.resumed.get().place).toBeNull();
  });

  test("the notice goes away when you play", () => {
    session.resume(HARD_PART);
    player.play();
    expect(session.resumed.get().place).toBeNull();
  });

  test.each<[string, () => void]>([
    ["playing", () => player.play()],
    ["jumped", () => player.seek(4000)],
    ["set a loop", () => player.setLoop({ startBar: 0, endBar: 1 })],
    ["set a speed", () => player.setRate(0.5)],
  ])("does nothing to somebody who has %s already", (_, act) => {
    act();
    const before = player.place;
    session.resume(HARD_PART);
    expect(player.place).toEqual(before);
    expect(session.resumed.get().place).toBeNull();
  });

  test("only a place that is better than the start, and that the song still has", () => {
    expect(worthResuming(START, bars)).toBeNull();
    expect(worthResuming({ ...START, positionMs: 1500 }, bars)).toBeNull();
    expect(worthResuming({ ...START, positionMs: 2500 }, bars)).not.toBeNull();
    expect(worthResuming({ ...START, rate: 0.8 }, bars)).not.toBeNull();
    expect(worthResuming({ ...START, positionMs: 20_000 }, bars)).toBeNull();
    expect(worthResuming({ ...HARD_PART, loop: { startBar: 8, endBar: 11 } }, bars)).toBeNull();
  });

  test("says where that is", () => {
    expect(placeText(HARD_PART, bars)).toBe("bar 5 at 75%");
    expect(placeText({ ...START, positionMs: 4100 }, bars)).toBe("bar 3");
    const one = { positionMs: 2000, rate: 1, loop: { startBar: 1, endBar: 2 } };
    expect(placeText(one, bars)).toBe("bar 2");
  });
});

/** What the page does when it goes to the background. */
function hidePage(): void {
  session.report(true);
}
