import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { YT_STATE, type YouTubePlayer } from "../src/lib/player/youtube-api.ts";
import { YouTubeTransport } from "../src/lib/player/youtube-transport.ts";

/**
 * As YouTube documents it: `seekTo` on a video that has not been started starts it. The reported
 * time follows a seek only after a moment, when the frame has sent its next message.
 */
class FakePlayer implements YouTubePlayer {
  state = -1;
  time = 0;
  seeks: number[] = [];
  playVideo(): void {
    this.state = YT_STATE.playing;
  }
  pauseVideo(): void {
    this.state = YT_STATE.paused;
  }
  seekTo(seconds: number): void {
    this.seeks.push(seconds);
    if (this.state !== YT_STATE.paused) this.state = YT_STATE.playing;
  }
  setPlaybackRate(): void {}
  getAvailablePlaybackRates(): number[] {
    return [0.5, 1, 1.5];
  }
  setVolume(): void {}
  getCurrentTime(): number {
    return this.time;
  }
  getDuration(): number {
    return 60;
  }
  destroy(): void {}
}

afterEach(() => transport.destroy());

let now: number;
let video: FakePlayer;
let transport: YouTubeTransport;
beforeEach(() => {
  now = 0;
  video = new FakePlayer();
  transport = new YouTubeTransport(video, () => now);
});

describe("before the video has been started", () => {
  test("taking over the position does not start it", () => {
    transport.seek(12_000);
    expect(video.state).toBe(-1);
    expect(transport.positionMs).toBe(12_000);
  });

  test("playing starts from that position", () => {
    transport.seek(12_000);
    void transport.play();
    expect(video.state).toBe(YT_STATE.playing);
    expect(video.seeks).toEqual([12]);
  });

  test("so does pressing play inside the video itself", () => {
    transport.seek(12_000);
    video.playVideo();
    transport.onStateChange(YT_STATE.playing);
    expect(video.seeks).toEqual([12]);
    expect(transport.positionMs).toBe(12_000);
  });
});

describe("while playing", () => {
  beforeEach(() => {
    void transport.play();
    video.time = 20;
    transport.onStateChange(YT_STATE.playing);
  });

  test("an old position reported just after a seek is ignored", () => {
    transport.seek(5000);
    now += 50;
    transport.sample();
    expect(transport.positionMs).toBeLessThan(5100);
    video.time = 5.1;
    now += 200;
    transport.sample();
    expect(transport.positionMs).toBeGreaterThan(5000);
    expect(transport.positionMs).toBeLessThan(5400);
  });

  test("moving back after the end waits for play", () => {
    video.time = 60;
    video.state = YT_STATE.ended;
    transport.onStateChange(YT_STATE.ended);
    expect(transport.positionMs).toBe(60_000);
    transport.seek(30_000);
    expect(video.state).toBe(YT_STATE.ended);
    expect(transport.positionMs).toBe(30_000);
    void transport.play();
    expect(video.seeks).toEqual([30]);
  });

  test("jumping inside the video itself is followed", () => {
    now += 200;
    video.time = 40;
    transport.sample();
    expect(transport.positionMs).toBe(40_000);
  });

  test("a seek YouTube did not carry out is given up on", () => {
    transport.seek(5000);
    now += 3000;
    video.time = 23;
    transport.sample();
    expect(transport.positionMs).toBe(23_000);
  });
});
