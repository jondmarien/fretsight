import type { TrackKind } from "@fretsight/schema";
import type { AudioOutput } from "./audio-output.ts";
import { Cues } from "./cues.ts";
import { createStore, type ReadableStore, type Store } from "../store.ts";
import { type BarRange, crossedEnd, rangeTimes, type TimeRange } from "./loop.ts";
import { type ClickSink, Metronome, planCountIn } from "./metronome.ts";
import type { StringSink, TabSound } from "./tab-sound.ts";
import { EMPTY_TIMELINE, stepBar, type Timeline } from "./timeline.ts";
import type { TrackDeck } from "./track-deck.ts";
import type { Transport, TransportEvent } from "./transport.ts";

export type Source = TrackKind | "youtube";

export interface PlayerState {
  source: Source | null;
  /** Set while a source is being swapped in. */
  switchingTo: Source | null;
  playing: boolean;
  /** Beat number of a running count-in, from 1, or null. */
  counting: number | null;
  ready: boolean;
  durationMs: number;
  rate: number;
  rates: readonly number[] | null;
  volume: number;
  loop: BarRange | null;
  metronome: boolean;
  countIn: boolean;
  /** The tab itself is played too, by a simple guitar sound. */
  tabSound: boolean;
  /** The current source could not be played. */
  failed: boolean;
  /** Goes up whenever the position jumps, for views that otherwise only follow playback. */
  jumps: number;
}

export interface PlayerDeps {
  sources: readonly Source[];
  createDeck: (kind: TrackKind) => TrackDeck;
  output: Pick<AudioOutput, "resume" | "close" | "setVolume">;
  clicks: ClickSink;
  strings: StringSink;
  durationMs: number;
}

export const MIN_RATE = 0.5;
export const MAX_RATE = 1.25;
export const RATE_STEP = 0.05;
/** Short enough that a loop does not audibly overrun, long enough to cost nothing. */
const TICK_MS = 20;
/** A seek that takes longer than this has got lost, for example because the source was changed. */
const MAX_SEEK_S = 0.5;

/** In steps of a thousandth, so that every whole number of beats a minute can be reached. */
export function clampRate(rate: number, allowed: readonly number[] | null): number {
  const clamped = Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(rate * 1000) / 1000));
  if (!allowed || allowed.length === 0) return clamped;
  const usable = allowed.filter((value) => value >= MIN_RATE && value <= MAX_RATE);
  return usable.reduce(
    (best, value) => (Math.abs(value - clamped) < Math.abs(best - clamped) ? value : best),
    usable[0] ?? 1,
  );
}

/**
 * The one place that knows what is playing. It drives whichever transport is active and layers
 * our own loop, count-in and metronome on top. Position is read, not stored: it changes too often.
 */
export class Player {
  readonly #deps: PlayerDeps;
  readonly #store: Store<PlayerState>;
  readonly #metronome: Metronome;
  readonly #strings: Cues<TabSound>;
  #tabSounds: readonly TabSound[] = [];
  #deck: TrackDeck | null = null;
  #youtube: Transport | null = null;
  #active: Transport | null = null;
  #unsubscribe: (() => void)[] = [];
  #timeline: Timeline = EMPTY_TIMELINE;
  #ticker: ReturnType<typeof setInterval> | undefined;
  #countTimers: ReturnType<typeof setTimeout>[] = [];
  #lastTickMs = 0;
  /** When the jump under way began, on the sink's clock. Until it is done nothing can be in time. */
  #seekingSinceS: number | null = null;
  /** Where to resume when a source is not there yet. */
  #parkedMs = 0;
  #resumeWhenMounted = false;
  /** Tells a finished source change whether a newer one has replaced it. */
  #switchId = 0;
  #destroyed = false;

  constructor(deps: PlayerDeps) {
    this.#deps = deps;
    this.#metronome = new Metronome(deps.clicks);
    this.#strings = new Cues(deps.strings, ({ midi, lengthMs }, at, rate) =>
      deps.strings.pluck(at, midi, lengthMs / 1000 / rate),
    );
    this.#store = createStore<PlayerState>({
      source: null,
      switchingTo: null,
      playing: false,
      counting: null,
      ready: false,
      durationMs: deps.durationMs,
      rate: 1,
      rates: null,
      volume: 1,
      loop: null,
      metronome: false,
      countIn: false,
      tabSound: false,
      failed: false,
      jumps: 0,
    });
    const first = deps.sources[0];
    if (first) void this.setSource(first);
  }

  get state(): ReadableStore<PlayerState> {
    return this.#store;
  }

  get sources(): readonly Source[] {
    return this.#deps.sources;
  }

  get positionMs(): number {
    return this.#active ? this.#active.positionMs : this.#parkedMs;
  }

  get timeline(): Timeline {
    return this.#timeline;
  }

  setTimeline(timeline: Timeline): void {
    this.#timeline = timeline;
    this.#silence();
    this.#jumped();
  }

  async play(): Promise<void> {
    const { playing, counting, countIn } = this.#store.get();
    if (playing || counting !== null) return;
    if (!this.#active) {
      this.#resumeWhenMounted = true;
      return;
    }
    // Must happen inside the click or key press, or the browser keeps the audio context silent.
    void this.#deps.output.resume();
    const { loop } = this.#store.get();
    const range = loop && rangeTimes(this.#timeline.bars, loop);
    if (range && this.positionMs >= range.endMs - 5) this.#move(range.startMs);
    else if (this.positionMs >= this.#store.get().durationMs - 50) this.#move(range?.startMs ?? 0);
    if (countIn) this.#startCountIn();
    else await this.#startMedia();
  }

  pause(): void {
    this.#resumeWhenMounted = false;
    this.#stopCountIn();
    this.#active?.pause();
  }

  toggle(): void {
    const { playing, counting } = this.#store.get();
    if (playing || counting !== null) this.pause();
    else void this.play();
  }

  seek(ms: number): void {
    const wasCounting = this.#store.get().counting !== null;
    this.#stopCountIn();
    this.#move(ms);
    if (wasCounting) void this.play();
  }

  stepBar(direction: -1 | 1): void {
    this.seek(stepBar(this.#timeline.bars, this.positionMs, direction));
  }

  setRate(rate: number): void {
    const next = clampRate(rate, this.#store.get().rates);
    this.#active?.setRate(next);
    this.#store.patch({ rate: next });
    this.#silence();
  }

  /** One step slower or faster, through the speeds this source supports. */
  nudgeRate(direction: -1 | 1): void {
    const { rate, rates } = this.#store.get();
    if (!rates) return this.setRate(rate + direction * RATE_STEP);
    const usable = rates.filter((value) => value >= MIN_RATE && value <= MAX_RATE);
    const next = direction === 1 ? usable.find((v) => v > rate) : usable.findLast((v) => v < rate);
    if (next !== undefined) this.setRate(next);
  }

  setVolume(volume: number): void {
    const next = Math.min(1, Math.max(0, volume));
    this.#deck?.setVolume(next);
    this.#youtube?.setVolume(next);
    this.#deps.output.setVolume(next);
    this.#store.patch({ volume: next });
  }

  setLoop(loop: BarRange | null): void {
    this.#store.patch({ loop });
    this.#silence();
    const range = loop && rangeTimes(this.#timeline.bars, loop);
    if (!range) return;
    const position = this.positionMs;
    if (position < range.startMs || position >= range.endMs) this.seek(range.startMs);
  }

  setMetronome(on: boolean): void {
    if (on) void this.#deps.output.resume();
    this.#store.patch({ metronome: on });
    this.#metronome.reset();
  }

  /** Plays these notes along with the recording, in order of time. Null stops them. */
  setTabSound(sounds: readonly TabSound[] | null): void {
    if (sounds) void this.#deps.output.resume();
    this.#tabSounds = sounds ?? [];
    this.#strings.reset();
    this.#store.patch({ tabSound: sounds !== null });
  }

  setCountIn(on: boolean): void {
    this.#store.patch({ countIn: on });
  }

  /** Keeps position, speed and play state. YouTube only takes over once it is on the page. */
  async setSource(source: Source): Promise<void> {
    const state = this.#store.get();
    if (source === state.source && state.switchingTo === null) return;
    const id = ++this.#switchId;
    this.#stopCountIn();

    if (this.#deck && this.#active === this.#deck && source !== "youtube") {
      this.#store.patch({ switchingTo: source, failed: false });
      const loaded = await this.#select(this.#deck, source, id);
      if (id === this.#switchId)
        this.#store.patch({ switchingTo: null, ...(loaded && { source }) });
      return;
    }

    this.#park();
    this.#store.patch({ source, switchingTo: null, ready: false, failed: false });
    if (source === "youtube") {
      if (this.#youtube) this.#activate(this.#youtube);
      return;
    }
    if (!this.#deck) this.#deck = this.#deps.createDeck(source);
    else if (!(await this.#select(this.#deck, source, id))) return;
    this.#activate(this.#deck);
  }

  /** True when the track is in place and nothing else has been chosen meanwhile. */
  async #select(deck: TrackDeck, kind: TrackKind, id: number): Promise<boolean> {
    try {
      return (await deck.select(kind)) && id === this.#switchId;
    } catch {
      if (id === this.#switchId) this.#store.patch({ failed: true });
      return false;
    }
  }

  /** Called when the YouTube player has been created inside its frame on the page. */
  mountYouTube(transport: Transport): () => void {
    this.#youtube = transport;
    if (this.#store.get().source === "youtube") this.#activate(transport);
    return () => {
      if (this.#youtube !== transport) return;
      if (this.#active === transport) this.#park();
      this.#youtube = null;
      transport.destroy();
    };
  }

  retry(): void {
    const { source } = this.#store.get();
    if (!source || source === "youtube") return;
    this.#switchId++;
    this.#park();
    this.#deck?.destroy();
    this.#deck = this.#deps.createDeck(source);
    this.#store.patch({ failed: false, switchingTo: null });
    this.#activate(this.#deck);
  }

  /** True after `destroy`. Views that clean up later than the player must leave it alone. */
  get destroyed(): boolean {
    return this.#destroyed;
  }

  destroy(): void {
    this.#destroyed = true;
    this.#silence();
    this.#switchId++;
    this.#stopCountIn();
    this.#stopTicking();
    for (const stop of this.#unsubscribe) stop();
    this.#active = null;
    this.#deck?.destroy();
    this.#youtube?.destroy();
    this.#youtube = null;
    this.#deps.output.close();
  }

  /** Remembers position and intent, and silences the source we are leaving. */
  #park(): void {
    const { playing } = this.#store.get();
    this.#parkedMs = this.positionMs;
    this.#resumeWhenMounted ||= playing;
    for (const stop of this.#unsubscribe) stop();
    this.#unsubscribe = [];
    this.#active?.pause();
    this.#active = null;
    this.#stopTicking();
    this.#store.patch({ playing: false });
  }

  #activate(transport: Transport): void {
    for (const stop of this.#unsubscribe) stop();
    this.#active = transport;
    this.#unsubscribe = [transport.subscribe((event) => this.#onTransport(event))];
    const rate = clampRate(this.#store.get().rate, transport.rates);
    transport.setRate(rate);
    transport.setVolume(this.#store.get().volume);
    transport.seek(this.#parkedMs);
    this.#lastTickMs = this.#parkedMs;
    this.#store.patch({ rate, rates: transport.rates });
    if (transport.durationMs > 0) this.#onTransport("ready");
    if (this.#resumeWhenMounted) {
      this.#resumeWhenMounted = false;
      void this.#startMedia();
    }
  }

  #onTransport(event: TransportEvent): void {
    const transport = this.#active;
    if (!transport) return;
    switch (event) {
      case "ready":
        this.#store.patch({
          ready: true,
          durationMs: transport.durationMs || this.#store.get().durationMs,
        });
        break;
      case "play":
        this.#store.patch({ playing: true, failed: false });
        this.#lastTickMs = transport.positionMs;
        this.#beginCues("start");
        this.#startTicking();
        break;
      case "pause":
        this.#store.patch({ playing: false });
        this.#silence();
        this.#stopTicking();
        break;
      case "seeked":
        this.#lastTickMs = transport.positionMs;
        this.#beginCues("jump");
        this.#jumped();
        break;
      case "ended":
        this.#onEnded();
        break;
      case "error":
        this.#stopTicking();
        this.#store.patch({ playing: false, failed: true });
        break;
    }
  }

  #onEnded(): void {
    const { loop } = this.#store.get();
    const range = loop && rangeTimes(this.#timeline.bars, loop);
    this.#silence();
    if (range) {
      this.#move(range.startMs);
      void this.#startMedia();
      return;
    }
    this.#stopTicking();
    this.#store.patch({ playing: false });
  }

  async #startMedia(): Promise<void> {
    const transport = this.#active;
    if (!transport) return;
    try {
      await transport.play();
    } catch (error) {
      // Pausing before the audio got going is not a failure; a blocked or broken source is.
      const cancelled = error instanceof Error && error.name === "AbortError";
      if (!cancelled && transport === this.#active)
        this.#store.patch({ playing: false, failed: true });
    }
  }

  #move(ms: number): void {
    const end = this.#store.get().durationMs;
    const target = Math.min(Math.max(0, ms), end > 0 ? end : Number.POSITIVE_INFINITY);
    this.#parkedMs = target;
    this.#lastTickMs = target;
    this.#silence();
    this.#seekingSinceS = this.#store.get().playing ? this.#deps.clicks.now() : null;
    this.#active?.seek(target);
    this.#jumped();
  }

  #jumped(): void {
    this.#store.patch({ jumps: this.#store.get().jumps + 1 });
  }

  #beginCues(how: "start" | "jump"): void {
    this.#seekingSinceS = null;
    const { metronome, tabSound, playing } = this.#store.get();
    this.#silence();
    if (metronome && playing) this.#metronome.begin(how, this.positionMs);
    if (tabSound && playing) this.#strings.begin(how, this.positionMs);
  }

  /** Takes back every sound of our own that was planned but not heard yet. */
  #silence(): void {
    this.#metronome.reset();
    this.#strings.reset();
  }

  #startTicking(): void {
    this.#stopTicking();
    this.#ticker = setInterval(() => this.#tick(), TICK_MS);
    this.#tick();
  }

  #stopTicking(): void {
    clearInterval(this.#ticker);
    this.#ticker = undefined;
  }

  #tick(): void {
    const transport = this.#active;
    if (!transport) return;
    const { loop, metronome, tabSound, rate } = this.#store.get();
    const position = transport.positionMs;
    const range: TimeRange | null = loop && rangeTimes(this.#timeline.bars, loop);
    if (range && crossedEnd(range, this.#lastTickMs, position)) {
      this.#move(range.startMs);
      return;
    }
    this.#lastTickMs = position;
    if (this.#seekingSinceS !== null) {
      if (this.#deps.clicks.now() - this.#seekingSinceS < MAX_SEEK_S) return;
      this.#seekingSinceS = null;
    }
    const limitMs = range && position < range.endMs ? range.endMs : undefined;
    if (metronome) this.#metronome.tick(this.#timeline.beats, position, rate, limitMs);
    if (tabSound) this.#strings.tick(this.#tabSounds, position, rate, limitMs);
  }

  #startCountIn(): void {
    const { rate } = this.#store.get();
    const plan = planCountIn(this.#timeline.beats, this.positionMs, rate);
    const startAt = this.#deps.clicks.now() + 0.05;
    this.#store.patch({ counting: 1 });
    plan.clicks.forEach((click, i) => {
      this.#deps.clicks.click(startAt + click.atS, click.accent);
      if (i > 0) {
        this.#countTimers.push(
          setTimeout(() => this.#store.patch({ counting: i + 1 }), click.atS * 1000),
        );
      }
    });
    this.#countTimers.push(
      setTimeout(
        () => {
          this.#countTimers = [];
          this.#store.patch({ counting: null });
          void this.#startMedia();
        },
        (plan.leadS + 0.05) * 1000,
      ),
    );
  }

  #stopCountIn(): void {
    if (this.#store.get().counting === null) return;
    for (const timer of this.#countTimers) clearTimeout(timer);
    this.#countTimers = [];
    this.#deps.clicks.cancel();
    this.#store.patch({ counting: null });
  }
}
