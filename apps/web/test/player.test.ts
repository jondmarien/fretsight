import type { TrackKind } from "@fretsight/schema";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ClickSink } from "../src/lib/player/metronome.ts";
import { clampRate, Player, type Source } from "../src/lib/player/player.ts";
import type { TrainerPlan } from "../src/lib/player/trainer.ts";
import type { StringSink } from "../src/lib/player/tab-sound.ts";
import { TrackDeck } from "../src/lib/player/track-deck.ts";
import {
  type Transport,
  type TransportEvent,
  TransportListeners,
} from "../src/lib/player/transport.ts";
import { YT_STATE } from "../src/lib/player/youtube-api.ts";
import { YouTubeTransport } from "../src/lib/player/youtube-transport.ts";
import { FakeMedia, VirtualTime } from "./fake-media.ts";

const DURATION_S = 20;
const timeline = {
  bars: Array.from({ length: 10 }, (_, i) => ({ startMs: i * 2000, endMs: (i + 1) * 2000 })),
  beats: Array.from({ length: 40 }, (_, i) => ({ ms: i * 500, downbeat: i % 4 === 0 })),
};

let time: VirtualTime;
let media: Map<TrackKind, FakeMedia>;
let clicks: number[];
let plucks: { at: number; midi: number; seconds: number }[];
let closed: number;
/** Of the clicks and the tab sound. */
let ownVolume: number;
let player: Player;

function build(sources: Source[]): Player {
  const sink: ClickSink = {
    now: () => time.nowMs / 1000,
    click: (at) => void clicks.push(at),
    cancel: () => {
      clicks = clicks.filter((at) => at <= time.nowMs / 1000);
    },
  };
  const strings: StringSink = {
    now: () => time.nowMs / 1000,
    pluck: (at, midi, seconds) => void plucks.push({ at, midi, seconds }),
    cancel: () => {
      plucks = plucks.filter(({ at }) => at <= time.nowMs / 1000);
    },
  };
  const created = new Player({
    sources,
    durationMs: DURATION_S * 1000,
    output: {
      resume: () => Promise.resolve(),
      close: () => void closed++,
      setVolume: (volume) => void (ownVolume = volume),
    },
    clicks: sink,
    strings,
    createDeck: (kind) =>
      new TrackDeck(kind, (k) => {
        const element = new FakeMedia(time, DURATION_S);
        media.set(k, element);
        return element;
      }),
  });
  created.setTimeline(timeline);
  return created;
}

class FakeYouTube implements Transport {
  readonly rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  durationMs = DURATION_S * 1000;
  positionMs = 0;
  playing = false;
  rate = 1;
  destroyed = 0;
  readonly #listeners = new TransportListeners();
  play(): Promise<void> {
    this.playing = true;
    this.#listeners.emit("play");
    return Promise.resolve();
  }
  pause(): void {
    this.playing = false;
    this.#listeners.emit("pause");
  }
  seek(ms: number): void {
    this.positionMs = ms;
  }
  setRate(rate: number): void {
    this.rate = rate;
  }
  setVolume(): void {}
  subscribe(listener: (event: TransportEvent) => void): () => void {
    return this.#listeners.subscribe(listener);
  }
  destroy(): void {
    this.destroyed++;
  }
}

/** Like the real one, which reports a jump at once, and the end of the video later. */
class LateYouTube extends FakeYouTube {
  readonly #late = new TransportListeners();
  override seek(ms: number): void {
    super.seek(ms);
    this.#late.emit("seeked");
  }
  override subscribe(listener: (event: TransportEvent) => void): () => void {
    const stops = [super.subscribe(listener), this.#late.subscribe(listener)];
    return () => stops.forEach((stop) => stop());
  }
  end(): void {
    this.#late.emit("pause");
    this.#late.emit("ended");
  }
}

beforeEach(async () => {
  time = new VirtualTime();
  media = new Map();
  clicks = [];
  plucks = [];
  closed = 0;
  player = build(["original", "instrumental", "youtube"]);
  await time.advance(20);
});
afterEach(() => {
  player.destroy();
  time.restore();
});

const state = () => player.state.get();

test("starts on the first source, ready and paused", () => {
  expect(state()).toMatchObject({ source: "original", ready: true, playing: false });
});

describe("looping", () => {
  test("goes back to the start of the range when it reaches the end", async () => {
    player.setLoop({ startBar: 1, endBar: 2 });
    expect(player.positionMs).toBe(2000);
    await time.advance(100);
    void player.play();
    await time.advance(85 + 2000 + 100 + 500);
    expect(player.positionMs).toBeGreaterThan(2300);
    expect(player.positionMs).toBeLessThan(2700);
    expect(state().playing).toBe(true);
  });

  test("still loops when the range ends with the recording", async () => {
    player.setLoop({ startBar: 9, endBar: 10 });
    await time.advance(100);
    void player.play();
    await time.advance(500);
    media.get("original")?.end();
    await time.advance(200);
    expect(state().playing).toBe(true);
    expect(player.positionMs).toBeLessThan(18_500);
  });

  test("seeking past the loop on purpose does not snap back", async () => {
    player.setLoop({ startBar: 1, endBar: 2 });
    void player.play();
    await time.advance(200);
    player.seek(9000);
    await time.advance(500);
    expect(player.positionMs).toBeGreaterThan(9000);
  });
});

describe("count-in", () => {
  test("clicks one bar, then the recording starts from where it was", async () => {
    player.setCountIn(true);
    player.seek(4000);
    await time.advance(100);
    void player.play();
    expect(state()).toMatchObject({ counting: 1, playing: false });
    expect(clicks).toHaveLength(4);
    await time.advance(1100);
    expect(state().counting).toBe(3);
    expect(player.positionMs).toBe(4000);
    await time.advance(1200);
    expect(state()).toMatchObject({ counting: null, playing: true });
    expect(player.positionMs).toBeGreaterThan(4000);
  });

  test("a jump right before it does not swallow its clicks", async () => {
    player.setCountIn(true);
    player.seek(4000);
    void player.play();
    await time.advance(200);
    expect(clicks).toHaveLength(4);
  });

  test("choosing another source while it counts does not stop the music", async () => {
    player.setCountIn(true);
    for (const source of ["instrumental", "youtube", "original"] as const) {
      void player.play();
      await time.advance(300);
      void player.setSource(source);
      if (source === "youtube") player.mountYouTube(new FakeYouTube());
      await time.advance(300);
      expect(state()).toMatchObject({ counting: null, playing: true, source });
      player.pause();
      await time.advance(50);
    }
  });

  describe("choosing a source that is still loading while it counts", () => {
    beforeEach(async () => {
      player.setCountIn(true);
      void player.play();
      await time.advance(300);
      void player.setSource("instrumental");
    });

    test("play counts in once, without music on top of it", async () => {
      void player.play();
      await time.advance(500);
      expect(state().playing).toBe(false);
      expect(state().counting).not.toBeNull();
    });

    test("pause is a pause", async () => {
      void player.play();
      player.pause();
      await time.advance(3000);
      expect(state()).toMatchObject({ playing: false, counting: null });
    });

    test("another choice before it has loaded still ends in music", async () => {
      void player.setSource("original");
      await time.advance(500);
      expect(state()).toMatchObject({ playing: true, source: "original" });
    });
  });

  test("pressing play again while counting stops it, silently", async () => {
    player.setCountIn(true);
    void player.play();
    await time.advance(600);
    player.toggle();
    expect(state().counting).toBeNull();
    expect(clicks.every((at) => at <= time.nowMs / 1000)).toBe(true);
    await time.advance(3000);
    expect(state().playing).toBe(false);
  });
});

describe("speed trainer", () => {
  const plan: TrainerPlan = { kind: "build", from: 100, to: 125, step: 25, rounds: 2 };
  const round = () => state().trainer?.round;
  /** One bar of two seconds, and a little more for each start and seek. */
  const ROUND_MS = 2200;

  async function train(loop = { startBar: 1, endBar: 2 }, chosen = plan): Promise<void> {
    player.setLoop(loop);
    await time.advance(100);
    player.startTrainer(chosen);
    await time.advance(100);
  }

  test("changes the speed after the chosen number of rounds, and then stays", async () => {
    await train();
    void player.play();
    expect(state()).toMatchObject({ rate: 1, trainer: { plan, round: 0 } });
    await time.advance(ROUND_MS);
    expect(state()).toMatchObject({ rate: 1, trainer: { round: 1 } });
    await time.advance(ROUND_MS);
    expect(state()).toMatchObject({ rate: 1.25, trainer: { round: 2 }, playing: true });
    expect(media.get("original")?.playbackRate).toBe(1.25);
    await time.advance(3 * ROUND_MS);
    expect(state()).toMatchObject({ rate: 1.25, playing: true });
    expect(round()).toBeGreaterThanOrEqual(5);
  });

  test("starts at the beginning of the loop, wherever you are", async () => {
    player.setLoop({ startBar: 1, endBar: 2 });
    player.seek(9000);
    await time.advance(100);
    player.startTrainer({ ...plan, from: 75 });
    expect(player.positionMs).toBe(2000);
    expect(state().rate).toBe(0.75);
  });

  test("needs a loop", () => {
    player.startTrainer(plan);
    expect(state().trainer).toBeNull();
  });

  test("a pause keeps the round, and a jump back is not a round", async () => {
    await train();
    void player.play();
    await time.advance(ROUND_MS + 500);
    player.pause();
    await time.advance(200);
    void player.play();
    await time.advance(300);
    player.seek(2000);
    await time.advance(500);
    expect(round()).toBe(1);
  });

  test("a loop at the end of the recording counts each round once", async () => {
    await train({ startBar: 9, endBar: 10 });
    void player.play();
    await time.advance(500);
    media.get("original")?.end();
    await time.advance(300);
    expect(round()).toBe(1);
    expect(state().playing).toBe(true);
    // Here the end of the loop is noticed first, and the recording reports its end right after.
    await time.advance(1650);
    while (round() === 1) await time.advance(1);
    media.get("original")?.end();
    await time.advance(300);
    expect(round()).toBe(2);
    expect(state().playing).toBe(true);
  });

  test("playing beyond the loop until the recording ends is not a round", async () => {
    await train();
    void player.play();
    await time.advance(100);
    player.seek(12_000);
    await time.advance(500);
    media.get("original")?.end();
    await time.advance(300);
    expect(round()).toBe(0);
  });

  test("ends with a speed set by hand and with the loop, and keeps the speed", async () => {
    for (const end of [
      () => player.setRate(0.9),
      () => player.nudgeRate(1),
      () => player.setLoop(null),
      () => player.stopTrainer(),
    ]) {
      await train(undefined, { ...plan, from: 75 });
      end();
      expect(state().trainer).toBeNull();
      expect(state().rate).not.toBe(1);
    }
  });

  test("another range starts it again, and the same one does not", async () => {
    await train(undefined, { ...plan, rounds: 1 });
    void player.play();
    await time.advance(ROUND_MS);
    player.setLoop({ startBar: 1, endBar: 2 });
    expect(state()).toMatchObject({ rate: 1.25, trainer: { round: 1 } });
    player.setLoop({ startBar: 1, endBar: 3 });
    expect(state()).toMatchObject({ rate: 1, trainer: { round: 0 } });
  });

  test("with count-in there is a bar of clicks at the new speed, only when that changes", async () => {
    await train();
    player.setCountIn(true);
    void player.play();
    await time.advance(2050 + ROUND_MS);
    expect(state()).toMatchObject({ counting: null, playing: true, trainer: { round: 1 } });
    clicks = [];
    while (state().counting === null) await time.advance(1);
    expect(state()).toMatchObject({ rate: 1.25, trainer: { round: 2 }, playing: false });
    await time.advance(100);
    expect(clicks).toHaveLength(4);
    expect((clicks[1] ?? 0) - (clicks[0] ?? 0)).toBeCloseTo(0.4, 5);
    await time.advance(1800);
    expect(state()).toMatchObject({ counting: null, playing: true });
    expect(player.positionMs).toBeLessThan(3000);
  });

  test("a pause during that count-in stays a pause", async () => {
    await train(undefined, { ...plan, rounds: 1 });
    void player.play();
    await time.advance(500);
    player.setCountIn(true);
    while (state().counting === null) await time.advance(1);
    await time.advance(100);
    player.toggle();
    await time.advance(3000);
    expect(state()).toMatchObject({ counting: null, playing: false, trainer: { round: 1 } });
    expect(clicks.every((at) => at <= time.nowMs / 1000)).toBe(true);
  });

  test("on YouTube too, a loop at the end of the video counts each round once", async () => {
    // The video says that it is over a moment after we have noticed the end of the loop.
    const youtube = new LateYouTube();
    await player.setSource("youtube");
    player.mountYouTube(youtube);
    await train({ startBar: 9, endBar: 10 });
    void player.play();
    youtube.positionMs = 19_990;
    await time.advance(25);
    youtube.positionMs = 20_000;
    await time.advance(25);
    expect(round()).toBe(1);
    youtube.end();
    await time.advance(25);
    expect(round()).toBe(1);
    expect(state().playing).toBe(true);
  });

  test("the end of the recording does not disturb the count-in before the next round", async () => {
    await train({ startBar: 9, endBar: 10 }, { ...plan, rounds: 1 });
    void player.play();
    await time.advance(500);
    player.setCountIn(true);
    while (state().counting === null) await time.advance(1);
    await time.advance(100);
    const planned = [...clicks];
    media.get("original")?.end();
    await time.advance(100);
    expect(round()).toBe(1);
    expect(clicks).toEqual(planned);
  });

  test("the end of a video does not send the next round to the start of the song", async () => {
    // The real transport, because it is the one that forgets its place when a video ends.
    let at = 0;
    const seeks: number[] = [];
    const video = {
      playVideo: () => {},
      pauseVideo: () => {},
      seekTo: (seconds: number) => {
        seeks.push(seconds);
        at = seconds;
      },
      setPlaybackRate: () => {},
      getAvailablePlaybackRates: () => [0.5, 0.75, 1, 1.25],
      setVolume: () => {},
      getCurrentTime: () => at,
      getDuration: () => DURATION_S,
      destroy: () => {},
    };
    const youtube = new YouTubeTransport(video, () => time.nowMs);
    await player.setSource("youtube");
    player.mountYouTube(youtube);
    player.setCountIn(true);
    player.setLoop({ startBar: 9, endBar: 10 });
    player.startTrainer({ ...plan, rounds: 1 });
    void player.play();
    await time.advance(2100);
    youtube.onStateChange(YT_STATE.playing);
    at = 19.99;
    youtube.sample();
    while (state().counting === null) await time.advance(1);
    at = DURATION_S;
    youtube.onStateChange(YT_STATE.ended);
    seeks.length = 0;
    await time.advance(2500);
    expect(state()).toMatchObject({ counting: null, trainer: { round: 1 } });
    expect(seeks).toEqual([18]);
  });

  test("starting it, or choosing another range, while the song plays counts in as well", async () => {
    player.setLoop({ startBar: 1, endBar: 2 });
    await time.advance(100);
    void player.play();
    await time.advance(300);
    player.setCountIn(true);
    player.startTrainer({ ...plan, from: 75 });
    expect(state()).toMatchObject({ rate: 0.75, playing: false, counting: 1 });
    expect(player.positionMs).toBe(2000);
    await time.advance(3500);
    expect(state()).toMatchObject({ playing: true, counting: null });
    player.setLoop({ startBar: 3, endBar: 4 });
    expect(state()).toMatchObject({ playing: false, counting: 1, trainer: { round: 0 } });
    expect(player.positionMs).toBe(6000);
  });

  test("goes on after a change of source, at the speed the new one can play", async () => {
    await train(undefined, { ...plan, from: 80, to: 125, step: 20, rounds: 1 });
    void player.play();
    await time.advance(500);
    await player.setSource("youtube");
    const youtube = new FakeYouTube();
    player.mountYouTube(youtube);
    expect(state()).toMatchObject({ rate: 0.75, playing: true, trainer: { round: 0 } });
    await player.setSource("original");
    await time.advance(200);
    expect(state()).toMatchObject({ rate: 0.8, playing: true, trainer: { round: 0 } });
  });
});

describe("metronome", () => {
  test("clicks on the song's beats while playing and stops with it", async () => {
    player.setMetronome(true);
    void player.play();
    await time.advance(1600);
    player.pause();
    const heard = clicks.length;
    expect(heard).toBe(4);
    await time.advance(1000);
    expect(clicks).toHaveLength(heard);
  });

  test("clicks once on the first beat when a loop starts over", async () => {
    player.setMetronome(true);
    player.setLoop({ startBar: 0, endBar: 1 });
    void player.play();
    // One time around has four beats, and the second one is under way.
    await time.advance(2700);
    expect(clicks).toHaveLength(6);
  });

  test("a click never drifts from its beat", async () => {
    player.setRate(0.5);
    player.setMetronome(true);
    void player.play();
    await time.advance(3300);
    // At half speed the beats are a second apart. The first click is planned before the sound.
    const position = player.positionMs;
    const now = time.nowMs;
    const heardAt = [0, 500, 1000, 1500].map((beat) => now - (position - beat) / 0.5);
    const errorsMs = heardAt.map((at, i) => (clicks[i] ?? 0) * 1000 - at);
    expect(Math.abs(errorsMs[0] ?? 99)).toBeLessThan(35);
    for (const error of errorsMs.slice(1)) expect(Math.abs(error)).toBeLessThan(1);
  });
});

describe("the sound of the tab", () => {
  // Bars are two seconds long, so these fall on beats 1 and 3 of the first two bars.
  const sounds = [0, 1000, 2000, 3000].map((ms, i) => ({ ms, midi: 60 + i, lengthMs: 400 }));
  const heard = () => plucks.map(({ midi }) => midi);

  test("plays along with the recording and stops with it", async () => {
    player.setTabSound(sounds);
    void player.play();
    await time.advance(1500);
    expect(heard()).toEqual([60, 61]);
    player.pause();
    await time.advance(1500);
    expect(heard()).toEqual([60, 61]);
    player.setTabSound(null);
    void player.play();
    await time.advance(1500);
    expect(heard()).toEqual([60, 61]);
  });

  test("rings longer at half speed, as the music does", async () => {
    player.setRate(0.5);
    player.setTabSound(sounds);
    void player.play();
    await time.advance(300);
    expect(plucks[0]).toMatchObject({ midi: 60, seconds: 0.8 });
  });

  test("starts over with the loop and never plays what lies behind it", async () => {
    player.setTabSound(sounds);
    player.setLoop({ startBar: 0, endBar: 1 });
    void player.play();
    await time.advance(3700);
    expect(heard()).toEqual([60, 61, 60, 61]);
  });

  test("changes to other notes without a pause", async () => {
    player.setTabSound(sounds);
    void player.play();
    await time.advance(500);
    player.setTabSound(sounds.map((sound) => ({ ...sound, midi: sound.midi + 12 })));
    await time.advance(1000);
    expect(heard()).toEqual([60, 73]);
    expect(state().playing).toBe(true);
  });

  test("goes on when the metronome is switched on", async () => {
    player.setTabSound(sounds);
    void player.play();
    await time.advance(950);
    player.setMetronome(true);
    await time.advance(200);
    expect(heard()).toEqual([60, 61]);
  });
});

describe("sources", () => {
  test("a new passage starts on the requested track in the same gesture", async () => {
    void player.play();
    await time.advance(3000);
    player.setVolume(0.6);
    player.cueTrack("instrumental", 1250);
    void player.play();
    expect(media.get("original")?.paused).toBe(true);
    expect(media.get("instrumental")).toMatchObject({
      paused: false,
      currentTime: 1.25,
      muted: false,
      volume: 0.6,
    });
    await time.advance(500);
    expect(state()).toMatchObject({ playing: true, source: "instrumental", switchingTo: null });
  });

  test("cueing cancels a pending switch and stays paused until play", async () => {
    void player.play();
    await time.advance(3000);
    void player.setSource("instrumental");
    player.cueTrack("original", 1250);
    await time.advance(700);
    expect(player.positionMs).toBe(1250);
    expect(state()).toMatchObject({ playing: false, source: "original", switchingTo: null });
    expect(media.get("instrumental")?.paused).toBe(true);
  });

  test("switching to another track keeps place and playing", async () => {
    void player.play();
    await time.advance(3025);
    void player.setSource("instrumental");
    expect(state().switchingTo).toBe("instrumental");
    await time.advance(700);
    expect(state()).toMatchObject({ source: "instrumental", switchingTo: null, playing: true });
    expect(Math.abs(player.positionMs - 3655)).toBeLessThanOrEqual(15);
  });

  test("YouTube picks up at the same place once its player is on the page", async () => {
    player.setRate(0.8);
    void player.play();
    await time.advance(2025);
    const at = player.positionMs;
    void player.setSource("youtube");
    expect(media.get("original")?.paused).toBe(true);
    expect(player.positionMs).toBeCloseTo(at, 0);

    const youtube = new FakeYouTube();
    player.mountYouTube(youtube);
    expect(youtube.positionMs).toBeCloseTo(at, 0);
    expect(youtube.playing).toBe(true);
    expect(state().rate).toBe(0.75);
    expect(youtube.rate).toBe(0.75);

    youtube.positionMs = 7000;
    void player.setSource("original");
    await time.advance(200);
    expect(state()).toMatchObject({ source: "original", playing: true, rates: null });
    expect(player.positionMs).toBeGreaterThan(7000);
    expect(player.positionMs).toBeLessThan(7250);
  });

  test("choosing YouTube while a track is still being swapped in leaves YouTube in charge", async () => {
    const youtube = new FakeYouTube();
    player.mountYouTube(youtube);
    void player.play();
    await time.advance(1000);
    void player.setSource("instrumental");
    await time.advance(30);
    void player.setSource("youtube");
    await time.advance(1500);
    expect(state()).toMatchObject({ source: "youtube", switchingTo: null, playing: true });
    expect(youtube.playing).toBe(true);
    for (const element of media.values()) expect(element.paused).toBe(true);
  });

  test("going back to YouTube while a track is loading does not start both", async () => {
    const youtube = new FakeYouTube();
    player.mountYouTube(youtube);
    void player.setSource("youtube");
    void player.play();
    void player.setSource("instrumental");
    await time.advance(5);
    void player.setSource("youtube");
    await time.advance(1500);
    expect(state()).toMatchObject({ source: "youtube", playing: true });
    expect(youtube.playing).toBe(true);
    for (const element of media.values()) expect(element.paused).toBe(true);
  });

  test("a track that fails to load after YouTube can be retried", async () => {
    const youtube = new FakeYouTube();
    player.mountYouTube(youtube);
    void player.setSource("youtube");
    void player.setSource("instrumental");
    media.get("instrumental")?.fail();
    await time.advance(50);
    expect(state()).toMatchObject({ source: "instrumental", switchingTo: null, failed: true });
    player.retry();
    await time.advance(50);
    void player.play();
    await time.advance(100);
    expect(state()).toMatchObject({ source: "instrumental", failed: false, playing: true });
  });

  test("a track that cannot be loaded is reported, and retry recovers", async () => {
    media.get("original")?.fail();
    expect(state()).toMatchObject({ failed: true, playing: false });
    player.retry();
    await time.advance(100);
    void player.play();
    await time.advance(100);
    expect(state()).toMatchObject({ failed: false, playing: true });
  });

  test("a song without any audio has no source and ignores play", async () => {
    const silent = build([]);
    await silent.play();
    expect(silent.state.get()).toMatchObject({ source: null, playing: false });
    silent.destroy();
  });
});

describe("speed", () => {
  test("stays between 50 and 125 percent", () => {
    player.setRate(0.1);
    expect(state().rate).toBe(0.5);
    player.setRate(3);
    expect(state().rate).toBe(1.25);
  });
  test("steps by five percent without rounding noise", () => {
    for (let i = 0; i < 3; i++) player.nudgeRate(-1);
    expect(state().rate).toBe(0.85);
  });
  test("snaps to what the source supports", () => {
    expect(clampRate(0.85, [0.25, 0.5, 0.75, 1, 1.25, 2])).toBe(0.75);
    expect(clampRate(2, [0.5, 1, 1.25, 2])).toBe(1.25);
  });
});

test("playing again at the very end starts over", async () => {
  player.seek(DURATION_S * 1000);
  await time.advance(100);
  void player.play();
  await time.advance(300);
  expect(player.positionMs).toBeLessThan(1000);
  expect(state().playing).toBe(true);
});

test("leaving the song closes the click sound and destroys YouTube once", () => {
  const youtube = new FakeYouTube();
  const unmount = player.mountYouTube(youtube);
  player.destroy();
  unmount();
  expect(closed).toBe(1);
  expect(youtube.destroyed).toBe(1);
});

test("one volume for the recording, YouTube, the clicks and the tab sound", () => {
  player = build(["original", "youtube"]);
  player.setVolume(0.4);
  expect([media.get("original")?.volume, ownVolume]).toEqual([0.4, 0.4]);
  player.setVolume(7);
  expect(player.state.get().volume).toBe(1);
  player.setVolume(0);
  expect([media.get("original")?.volume, ownVolume]).toEqual([0, 0]);
});
