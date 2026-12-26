import type { TrackKind } from "@fretsight/schema";
import { type Transport, type TransportEvent, TransportListeners } from "./transport.ts";

/** The parts of HTMLAudioElement we use, so tests can run without a browser. */
export interface MediaElement {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly readyState: number;
  playbackRate: number;
  preservesPitch: boolean;
  muted: boolean;
  volume: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  removeAttribute(name: string): void;
}

/** Sound cards work in blocks of up to 23 ms, so asking for less than half of that never ends. */
const MAX_DRIFT_S = 0.015;
/** Inaudible under the track that is still playing. */
const HUSHED = 0.001;
const MAX_ALIGN_ATTEMPTS = 5;
const SEEK_TIMEOUT_MS = 1500;
const STEADY_SAMPLE_MS = 15;
const STEADY_SAMPLES = 4;
const STEADY_MAX_SAMPLES = 60;
const STEADY_WITHIN_S = 0.004;

/**
 * Plays one of several equally long tracks of the same song. Switching starts the new track silently,
 * lines it up with the one still sounding, and only then swaps them, so there is no gap or jump.
 */
export class TrackDeck implements Transport {
  readonly rates = null;
  readonly #listeners = new TransportListeners();
  readonly #elements = new Map<TrackKind, MediaElement>();
  readonly #create: (kind: TrackKind) => MediaElement;
  #active: MediaElement;
  #kind: TrackKind;
  #rate = 1;
  #volume = 1;
  #switchId = 0;
  #incoming: MediaElement | null = null;
  readonly #cleanups: (() => void)[] = [];

  constructor(kind: TrackKind, create: (kind: TrackKind) => MediaElement) {
    this.#create = create;
    this.#kind = kind;
    this.#active = this.#element(kind);
  }

  get kind(): TrackKind {
    return this.#kind;
  }

  get durationMs(): number {
    const seconds = this.#active.duration;
    return Number.isFinite(seconds) ? seconds * 1000 : 0;
  }

  get positionMs(): number {
    return this.#active.currentTime * 1000;
  }

  get playing(): boolean {
    return !this.#active.paused;
  }

  async play(): Promise<void> {
    await this.#active.play();
  }

  pause(): void {
    this.#incoming?.pause();
    this.#active.pause();
  }

  seek(ms: number): void {
    const seconds = Math.max(0, ms) / 1000;
    this.#active.currentTime = seconds;
    if (this.#incoming) this.#incoming.currentTime = seconds;
  }

  setRate(rate: number): void {
    this.#rate = rate;
    for (const element of this.#elements.values()) element.playbackRate = rate;
  }

  setVolume(volume: number): void {
    this.#volume = volume;
    for (const element of this.#elements.values())
      if (element !== this.#incoming) element.volume = volume;
  }

  subscribe(listener: (event: TransportEvent) => void): () => void {
    return this.#listeners.subscribe(listener);
  }

  /** The player has stopped for a new passage. No running clock to align with. */
  cue(kind: TrackKind): void {
    this.#switchId++;
    this.#dropIncoming();
    if (kind !== this.#kind) this.#use(kind, this.#element(kind));
  }

  /** Resolves to false when a newer switch replaced this one. */
  async select(kind: TrackKind): Promise<boolean> {
    const id = ++this.#switchId;
    this.#dropIncoming();
    if (kind === this.#kind) return true;

    const from = this.#active;
    const to = this.#element(kind);
    this.#incoming = to;
    hush(to);
    try {
      if (from.paused) await seekTo(to, from.currentTime);
      // Also when playing began, perhaps somewhere else, while the new track was loading.
      if (id === this.#switchId && !from.paused) await this.#alignWhilePlaying(from, to, id);
    } catch (error) {
      if (id === this.#switchId) this.#dropIncoming();
      throw error;
    }
    if (id !== this.#switchId) return false;

    // The listener may have paused, resumed or moved while the new track was loading.
    if (from.paused) {
      to.pause();
      if (Math.abs(to.currentTime - from.currentTime) > 0.001) to.currentTime = from.currentTime;
    } else if (to.paused) {
      await startQuietly(to);
      if (id !== this.#switchId) return false;
    }
    this.#incoming = null;
    this.#use(kind, to);
    return true;
  }

  #use(kind: TrackKind, to: MediaElement): void {
    const from = this.#active;
    this.#active = to;
    this.#kind = kind;
    to.muted = false;
    to.volume = this.#volume;
    from.pause();
  }

  destroy(): void {
    this.#switchId++;
    this.#listeners.clear();
    for (const cleanup of this.#cleanups) cleanup();
    for (const element of this.#elements.values()) {
      element.pause();
      element.removeAttribute("src");
      element.load();
    }
    this.#elements.clear();
  }

  async #alignWhilePlaying(from: MediaElement, to: MediaElement, id: number): Promise<void> {
    await seekTo(to, from.currentTime);
    if (id !== this.#switchId || from.paused) return;
    await startQuietly(to);
    // A seek while playing costs time of its own, so aim ahead by what the last one cost.
    let lead = 0;
    for (let attempt = 0; attempt < MAX_ALIGN_ATTEMPTS; attempt++) {
      const drift = await steadyDrift(from, to);
      if (id !== this.#switchId || from.paused || Math.abs(drift) <= MAX_DRIFT_S) return;
      lead += drift;
      await seekTo(to, Math.max(0, from.currentTime + lead));
    }
  }

  #dropIncoming(): void {
    this.#incoming?.pause();
    this.#incoming = null;
  }

  #element(kind: TrackKind): MediaElement {
    const existing = this.#elements.get(kind);
    if (existing) return existing;
    const element = this.#create(kind);
    element.preservesPitch = true;
    element.playbackRate = this.#rate;
    element.volume = this.#volume;
    this.#elements.set(kind, element);

    const forward = (type: string, event: TransportEvent): void => {
      // Only the track you can hear speaks for the deck.
      const listener = (): void => {
        if (element === this.#active) this.#listeners.emit(event);
      };
      element.addEventListener(type, listener);
      this.#cleanups.push(() => element.removeEventListener(type, listener));
    };
    forward("play", "play");
    forward("pause", "pause");
    forward("seeked", "seeked");
    forward("ended", "ended");
    forward("loadedmetadata", "ready");
    forward("error", "error");
    return element;
  }
}

/**
 * Not `muted`: Chromium plays muted media on a separate clock, and unmuting would shift the track
 * by about 40 ms right after we lined it up. iPhones ignore `volume`, so there it has to be muted.
 */
function hush(element: MediaElement): void {
  element.volume = HUSHED;
  if (element.volume > HUSHED * 2) element.muted = true;
}

/** Pausing while `play()` is still starting rejects it. That is the listener's choice, not a fault. */
async function startQuietly(element: MediaElement): Promise<void> {
  try {
    await element.play();
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  }
}

/**
 * How far `to` is behind `from`, in seconds. After a start or seek a browser's clock first runs,
 * then stands still for up to 100 ms, so only a distance that stays the same can be trusted.
 */
async function steadyDrift(from: MediaElement, to: MediaElement): Promise<number> {
  const recent: number[] = [];
  for (let i = 0; i < STEADY_MAX_SAMPLES; i++) {
    recent.push(from.currentTime - to.currentTime);
    if (recent.length > STEADY_SAMPLES) recent.shift();
    const steady = Math.max(...recent) - Math.min(...recent) < STEADY_WITHIN_S;
    if (from.paused || (recent.length === STEADY_SAMPLES && steady)) break;
    await new Promise((resolve) => setTimeout(resolve, STEADY_SAMPLE_MS));
  }
  return recent.at(-1) ?? 0;
}

async function seekTo(element: MediaElement, seconds: number): Promise<void> {
  // Before the metadata is in, a seek is only remembered and never reports "seeked".
  if (element.readyState === 0) await once(element, "loadedmetadata", null);
  const landed = once(element, "seeked", SEEK_TIMEOUT_MS);
  element.currentTime = seconds;
  await landed;
}

/** With a limit, waiting too long counts as done: some browsers skip "seeked" for tiny moves. */
function once(element: MediaElement, type: string, limitMs: number | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      element.removeEventListener(type, onEvent);
      element.removeEventListener("error", onError);
    };
    const onEvent = (): void => {
      stop();
      resolve();
    };
    const onError = (): void => {
      stop();
      reject(new Error("The track could not be loaded"));
    };
    const timer = limitMs === null ? undefined : setTimeout(onEvent, limitMs);
    element.addEventListener(type, onEvent);
    element.addEventListener("error", onError);
  });
}
