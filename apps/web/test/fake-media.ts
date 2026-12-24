import { jest } from "bun:test";
import type { MediaElement } from "../src/lib/player/track-deck.ts";

/** Virtual time shared by timers and fake media, so tests are exact and instant. */
export class VirtualTime {
  nowMs = 0;

  constructor() {
    jest.useFakeTimers();
  }

  async advance(ms: number): Promise<void> {
    for (let done = 0; done < ms; done += 1) {
      this.nowMs += 1;
      jest.advanceTimersByTime(1);
      await settle();
    }
  }

  restore(): void {
    jest.useRealTimers();
  }
}

export async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

/** Behaves like an <audio> element: starting and seeking take time, and events arrive later. */
export class FakeMedia implements MediaElement {
  duration = Number.NaN;
  preservesPitch = false;
  muted = false;
  volume = 1;
  readyState = 0;
  paused = true;
  seekCostMs = 40;
  startCostMs = 25;
  /**
   * As measured in Chromium: after a seek or start the clock runs for a moment, then stands still
   * until sound really comes out. Neither "seeked" nor `play()` waits for that.
   */
  falseStartMs = 15;
  rollCostMs = 60;
  src: string | null = "set";
  readonly #time: VirtualTime;
  readonly #listeners = new Map<string, Set<() => void>>();
  #base = 0;
  #since: number | null = null;
  #rate = 1;
  #rollId = 0;

  constructor(time: VirtualTime, durationS: number, loadCostMs = 10) {
    this.#time = time;
    setTimeout(() => {
      this.readyState = 4;
      this.duration = durationS;
      this.#emit("loadedmetadata");
    }, loadCostMs);
  }

  get currentTime(): number {
    if (this.#since === null) return this.#base;
    const moved = ((this.#time.nowMs - this.#since) / 1000) * this.#rate;
    return Math.min(this.duration || Number.POSITIVE_INFINITY, this.#base + moved);
  }

  set currentTime(seconds: number) {
    this.#base = seconds;
    this.#since = null;
    this.#rollId++;
    if (this.readyState === 0) return;
    setTimeout(() => {
      this.#emit("seeked");
      this.#roll();
    }, this.seekCostMs);
  }

  get playbackRate(): number {
    return this.#rate;
  }

  set playbackRate(rate: number) {
    this.#base = this.currentTime;
    if (this.#since !== null) this.#since = this.#time.nowMs;
    this.#rate = rate;
  }

  #roll(): void {
    const id = ++this.#rollId;
    if (this.paused) return;
    const later = (ms: number, change: () => void): void => {
      setTimeout(() => {
        if (!this.paused && id === this.#rollId) change();
      }, ms);
    };
    this.#since = this.#time.nowMs;
    later(this.falseStartMs, () => {
      this.#base = this.currentTime;
      this.#since = null;
    });
    later(this.rollCostMs, () => {
      this.#since = this.#time.nowMs;
    });
  }

  play(): Promise<void> {
    if (!this.paused) return Promise.resolve();
    this.paused = false;
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (this.paused) return reject(new DOMException("Interrupted by pause()", "AbortError"));
        this.#roll();
        this.#emit("play");
        resolve();
      }, this.startCostMs);
    });
  }

  pause(): void {
    if (this.paused) return;
    this.#base = this.currentTime;
    this.#since = null;
    this.paused = true;
    this.#emit("pause");
  }

  end(): void {
    this.#base = this.duration;
    this.#since = null;
    this.paused = true;
    this.#emit("pause");
    this.#emit("ended");
  }

  fail(): void {
    this.#emit("error");
  }

  load(): void {}

  removeAttribute(name: string): void {
    if (name === "src") this.src = null;
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.#listeners.get(type) ?? new Set();
    set.add(listener);
    this.#listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  #emit(type: string): void {
    for (const listener of [...(this.#listeners.get(type) ?? [])]) listener();
  }
}
