import { MediaClock } from "./media-clock.ts";
import { type Transport, type TransportEvent, TransportListeners } from "./transport.ts";
import { YT_STATE, type YouTubePlayer } from "./youtube-api.ts";

const SAMPLE_MS = 200;
/** YouTube reports the old position until its frame has caught up with a seek. */
const SEEK_SETTLE_MS = 1500;

/** Wraps a ready YouTube player. Its clock only updates a few times a second, so we fill the gaps. */
export class YouTubeTransport implements Transport {
  readonly rates: readonly number[];
  readonly #player: YouTubePlayer;
  readonly #clock: MediaClock;
  readonly #listeners = new TransportListeners();
  readonly #now: () => number;
  #playing = false;
  /**
   * Where to begin once someone presses play. Asking YouTube to seek before the first play or after
   * the end would start the video.
   */
  #startAtMs: number | null = 0;
  #seek: { fromMs: number; toMs: number; at: number } | null = null;
  #sampler: ReturnType<typeof setInterval> | undefined;

  constructor(player: YouTubePlayer, now: () => number = () => performance.now()) {
    this.#player = player;
    this.#now = now;
    this.#clock = new MediaClock(now);
    this.rates = player.getAvailablePlaybackRates();
  }

  get durationMs(): number {
    return this.#player.getDuration() * 1000;
  }

  get positionMs(): number {
    return this.#clock.read();
  }

  get playing(): boolean {
    return this.#playing;
  }

  play(): Promise<void> {
    this.#begin();
    this.#player.playVideo();
    return Promise.resolve();
  }

  pause(): void {
    this.#player.pauseVideo();
  }

  seek(ms: number): void {
    if (this.#startAtMs === null) {
      this.#seek = { fromMs: this.#player.getCurrentTime() * 1000, toMs: ms, at: this.#now() };
      this.#player.seekTo(ms / 1000, true);
    } else this.#startAtMs = ms;
    this.#clock.jump(ms);
    this.#listeners.emit("seeked");
  }

  /** Compares our clock with YouTube's. Runs by itself while playing. */
  sample(): void {
    const reportedMs = this.#player.getCurrentTime() * 1000;
    if (this.#seek) {
      const { fromMs, toMs, at } = this.#seek;
      const stale = Math.abs(reportedMs - fromMs) < Math.abs(reportedMs - toMs);
      if (stale && this.#now() - at < SEEK_SETTLE_MS) return;
      this.#seek = null;
    }
    this.#clock.sample(reportedMs);
  }

  setRate(rate: number): void {
    this.#player.setPlaybackRate(rate);
    this.#clock.setRate(rate);
  }

  setVolume(volume: number): void {
    this.#player.setVolume(Math.round(volume * 100));
  }

  subscribe(listener: (event: TransportEvent) => void): () => void {
    return this.#listeners.subscribe(listener);
  }

  /** Wire this to the player's `onStateChange`. */
  onStateChange(state: number): void {
    const playing = state === YT_STATE.playing;
    // Also reached when someone presses play inside the video.
    if (playing) this.#begin();
    if (this.#startAtMs === null) this.sample();
    this.#clock.setRunning(playing);
    if (state === YT_STATE.ended) {
      this.#startAtMs = 0;
      this.#setPlaying(false);
      this.#listeners.emit("ended");
      return;
    }
    if (playing && !this.#playing) {
      this.#setPlaying(true);
      this.#listeners.emit("ready");
      this.#listeners.emit("play");
    } else if (state === YT_STATE.paused && this.#playing) {
      this.#setPlaying(false);
      this.#listeners.emit("pause");
    }
  }

  onError(): void {
    this.#setPlaying(false);
    this.#listeners.emit("error");
  }

  destroy(): void {
    this.#setPlaying(false);
    this.#listeners.clear();
    this.#player.destroy();
  }

  #begin(): void {
    const ms = this.#startAtMs;
    this.#startAtMs = null;
    if (ms) this.seek(ms);
  }

  #setPlaying(playing: boolean): void {
    this.#playing = playing;
    clearInterval(this.#sampler);
    this.#sampler = playing ? setInterval(() => this.sample(), SAMPLE_MS) : undefined;
    if (!playing) this.#clock.setRunning(false);
  }
}
