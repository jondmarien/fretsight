import { MediaClock } from "./media-clock.ts";
import { type Transport, type TransportEvent, TransportListeners } from "./transport.ts";
import { YT_STATE, type YouTubePlayer } from "./youtube-api.ts";

const SAMPLE_MS = 200;

/** Wraps a ready YouTube player. Its clock only updates a few times a second, so we fill the gaps. */
export class YouTubeTransport implements Transport {
  readonly rates: readonly number[];
  readonly #player: YouTubePlayer;
  readonly #clock: MediaClock;
  readonly #listeners = new TransportListeners();
  #playing = false;
  #sampler: ReturnType<typeof setInterval> | undefined;

  constructor(player: YouTubePlayer, now: () => number = () => performance.now()) {
    this.#player = player;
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
    this.#player.playVideo();
    return Promise.resolve();
  }

  pause(): void {
    this.#player.pauseVideo();
  }

  seek(ms: number): void {
    this.#player.seekTo(ms / 1000, true);
    this.#clock.jump(ms);
    this.#listeners.emit("seeked");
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
    this.#clock.sample(this.#player.getCurrentTime() * 1000);
    this.#clock.setRunning(playing);
    if (state === YT_STATE.ended) {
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

  #setPlaying(playing: boolean): void {
    this.#playing = playing;
    clearInterval(this.#sampler);
    this.#sampler = playing
      ? setInterval(() => this.#clock.sample(this.#player.getCurrentTime() * 1000), SAMPLE_MS)
      : undefined;
    if (!playing) this.#clock.setRunning(false);
  }
}
