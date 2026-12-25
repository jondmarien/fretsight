import { MAX_REPORT_MS, type PracticePlace, type PracticeReport } from "@fretsight/schema";
import { RequestError } from "../api/errors.ts";
import type { Player } from "../player/player.ts";
import { createStore, type ReadableStore } from "../store.ts";
import { placeOf, worthResuming } from "./place.ts";

/** Playing less than this is only listening to how a song goes. */
const MIN_PLAYED_MS = 5000;
const REPORT_EVERY_MS = 30_000;
/** How often we look whether the music moves. */
const LOOK_EVERY_MS = 1000;
/** Between two rounds the music can stop for a moment, which is not a pause. */
const PAUSE_MS = 1000;
/** Timers in the background run once a minute. A longer gap means that the computer slept. */
const LONGEST_GAP_MS = 65_000;

type Played = NonNullable<PracticeReport["played"]>;

export interface PracticeDeps {
  /** `leaving` = the page may be gone before the answer comes. */
  send: (report: PracticeReport, leaving: boolean) => Promise<void>;
  /** Milliseconds on a clock that nobody can set. */
  now: () => number;
  /** The calendar day here, such as `2026-12-25`. */
  today: () => string;
}

/** Asking again would get the same answer, and would hold up everything after it. */
const FINAL = new Set([400, 404, 409, 413]);

/**
 * One visit to a song. It counts how long the song plays, tells the server, and goes back to where
 * somebody stopped. It outlives its players, because new audio files mean a new player.
 */
export class PracticeSession {
  readonly #deps: PracticeDeps;
  /** Where we went back to, until the player moves on. */
  readonly #resumed = createStore<{ place: PracticePlace | null }>({ place: null });
  #player: Player | null = null;
  #detach: (() => void) | null = null;
  /** From the player before this one. */
  #last: PracticePlace | null = null;
  #playedMs = 0;
  /** Not in a report yet, by day. */
  readonly #fresh = new Map<string, number>();
  /** Reports the server has not confirmed, oldest first. They never change, so sending one again is safe. */
  #waiting: Played[] = [];
  #sending = false;
  /** When we last looked, and where the music was, or null while it does not play. */
  #lastLook: { at: number; positionMs: number } | null = null;
  #lastReport = 0;
  #sentPlace = "";
  #timer: ReturnType<typeof setInterval> | undefined;
  #pause: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: PracticeDeps) {
    this.#deps = deps;
  }

  get resumed(): ReadableStore<{ place: PracticePlace | null }> {
    return this.#resumed;
  }

  /** Follows a player until the returned function is called, which must be before it is destroyed. */
  attach(player: Player): () => void {
    this.#player = player;
    if (this.#last) goTo(player, this.#last);
    const stop = player.state.subscribe(() => this.#follow());
    this.#detach = () => {
      stop();
      this.#last = placeOf(player);
      this.#stop();
      this.report(true);
      this.#player = null;
      this.#detach = null;
    };
    const detach = this.#detach;
    return () => {
      if (this.#detach === detach) detach();
    };
  }

  /** Goes to the place from the server, unless somebody has started on their own meanwhile. */
  resume(saved: PracticePlace | null): void {
    const player = this.#player;
    const place = saved && player && worthResuming(saved, player.timeline.bars);
    if (!player || !place || this.#playedMs > 0) return;
    const { playing, counting, loop, rate } = player.state.get();
    if (playing || counting !== null || loop || rate !== 1 || player.positionMs > 0) return;
    goTo(player, place);
    this.#resumed.patch({ place });
  }

  /** From the first bar, at full speed, without a loop. */
  startOver(): void {
    this.dismiss();
    if (this.#player) goTo(this.#player, { positionMs: 0, rate: 1, loop: null });
  }

  dismiss(): void {
    this.#resumed.patch({ place: null });
  }

  /** Sends what is new, if anything. */
  report(leaving = false): void {
    this.#look();
    this.#lastReport = this.#deps.now();
    if (this.#playedMs < MIN_PLAYED_MS) return;
    for (const [day, total] of this.#fresh)
      for (let left = total; left > 0; left -= MAX_REPORT_MS)
        this.#waiting.push({ id: crypto.randomUUID(), day, ms: Math.min(left, MAX_REPORT_MS) });
    this.#fresh.clear();
    this.#send(leaving);
  }

  #send(leaving: boolean): void {
    if (this.#sending && !leaving) return;
    const place = this.#player ? placeOf(this.#player) : this.#last;
    // There may be time for only one before the page is gone. The older ones have been sent before.
    const played = (leaving ? this.#waiting.at(-1) : this.#waiting[0]) ?? null;
    const placeKey = JSON.stringify(place);
    if (!place || (!played && placeKey === this.#sentPlace)) return;

    const before = this.#sentPlace;
    this.#sentPlace = placeKey;
    this.#sending = true;
    const settle = (): void => {
      this.#sending = false;
      if (!played) return;
      this.#waiting = this.#waiting.filter(({ id }) => id !== played.id);
      if (this.#waiting.length > 0) this.#send(leaving);
    };
    this.#deps.send({ place, played }, leaving).then(settle, (error: unknown) => {
      if (error instanceof RequestError && FINAL.has(error.status)) return settle();
      this.#sending = false;
      if (this.#sentPlace === placeKey) this.#sentPlace = before;
    });
  }

  #follow(): void {
    const active = this.#isActive();
    if (active && this.#pause) {
      clearTimeout(this.#pause);
      this.#pause = undefined;
    }
    if (active && !this.#lastLook) {
      this.dismiss();
      this.#lastLook = { at: this.#deps.now(), positionMs: this.#player?.positionMs ?? 0 };
      this.#lastReport ||= this.#deps.now();
      this.#timer ??= setInterval(() => {
        this.#look();
        if (this.#deps.now() - this.#lastReport >= REPORT_EVERY_MS) this.report();
      }, LOOK_EVERY_MS);
    } else if (!active && this.#lastLook) {
      this.#look();
      this.#lastLook = null;
      this.#pause = setTimeout(() => {
        this.#stop();
        this.report();
      }, PAUSE_MS);
    }
  }

  /** A count-in is practice too. */
  #isActive(): boolean {
    const { playing, counting } = this.#player?.state.get() ?? {};
    return playing === true || typeof counting === "number";
  }

  #stop(): void {
    this.#look();
    this.#lastLook = null;
    this.#lastReport = 0;
    clearTimeout(this.#pause);
    clearInterval(this.#timer);
    this.#pause = undefined;
    this.#timer = undefined;
  }

  /**
   * Books the time since the last look, if the music has moved. After Play it can take seconds until a
   * recording has loaded, and nobody practises to silence.
   */
  #look(): void {
    if (!this.#lastLook || !this.#player) return;
    const { at, positionMs: before } = this.#lastLook;
    const { positionMs } = this.#player;
    const now = this.#deps.now();
    this.#lastLook = { at: now, positionMs };
    const isSilent = positionMs === before && this.#player.state.get().counting === null;
    const ms = Math.round(Math.min(now - at, LONGEST_GAP_MS));
    if (isSilent || ms <= 0) return;
    this.#playedMs += ms;
    const day = this.#deps.today();
    this.#fresh.set(day, (this.#fresh.get(day) ?? 0) + ms);
  }
}

function goTo(player: Player, { positionMs, rate, loop }: PracticePlace): void {
  player.setLoop(loop);
  player.setRate(rate);
  player.seek(positionMs);
}
