import { MAX_REPORT_MS, type PracticePlace, type PracticeReport } from "@fretsight/schema";
import { RequestError } from "../api/errors.ts";
import type { Player } from "../player/player.ts";
import { createStore, type ReadableStore } from "../store.ts";
import { placeOf, worthResuming } from "./place.ts";

/** Playing less than this is only listening to how a song goes. */
const MIN_PLAYED_MS = 5000;
const REPORT_EVERY_MS = 30_000;
/** Between two rounds the music can stop for a moment, which is not a pause. */
const PAUSE_MS = 1000;
/** Timers in the background run once a minute. A longer gap means that the computer slept. */
const LONGEST_GAP_MS = 65_000;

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
  /** Not sent yet, by day. */
  readonly #waiting = new Map<string, number>();
  /** Since when it plays, or null. */
  #since: number | null = null;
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
    this.#count();
    this.#send(leaving);
  }

  #send(leaving: boolean): void {
    const place = this.#player ? placeOf(this.#player) : this.#last;
    if (!place || this.#playedMs < MIN_PLAYED_MS) return;
    const [day, waiting] = this.#waiting.entries().next().value ?? [];
    const placeKey = JSON.stringify(place);
    if (day === undefined && placeKey === this.#sentPlace) return;

    const ms = Math.min(waiting ?? 0, MAX_REPORT_MS);
    if (day !== undefined) this.#wait(day, -ms);
    // After a time without connection there can be more than fits into one report.
    const hasMore = this.#waiting.size > 0;
    const before = this.#sentPlace;
    this.#sentPlace = placeKey;
    const played = day === undefined ? null : { day, ms };
    this.#deps.send({ place, played }, leaving).then(
      () => hasMore && this.#send(leaving),
      (error: unknown) => {
        if (error instanceof RequestError && FINAL.has(error.status)) return;
        if (day !== undefined) this.#wait(day, ms);
        if (this.#sentPlace === placeKey) this.#sentPlace = before;
      },
    );
  }

  #follow(): void {
    const { playing, counting } = this.#player?.state.get() ?? {};
    const active = playing === true || typeof counting === "number";
    if (active && this.#pause) {
      clearTimeout(this.#pause);
      this.#pause = undefined;
    }
    if (active && this.#since === null) {
      this.dismiss();
      this.#since = this.#deps.now();
      this.#timer ??= setInterval(() => this.report(), REPORT_EVERY_MS);
    } else if (!active && this.#since !== null) {
      this.#count();
      this.#since = null;
      this.#pause = setTimeout(() => {
        this.#stop();
        this.report();
      }, PAUSE_MS);
    }
  }

  #stop(): void {
    this.#count();
    this.#since = null;
    clearTimeout(this.#pause);
    clearInterval(this.#timer);
    this.#pause = undefined;
    this.#timer = undefined;
  }

  /** Books the time since the last look. */
  #count(): void {
    if (this.#since === null) return;
    const now = this.#deps.now();
    const ms = Math.round(Math.min(now - this.#since, LONGEST_GAP_MS));
    this.#since = now;
    this.#playedMs += ms;
    this.#wait(this.#deps.today(), ms);
  }

  #wait(day: string, ms: number): void {
    const total = (this.#waiting.get(day) ?? 0) + ms;
    if (total > 0) this.#waiting.set(day, total);
    else this.#waiting.delete(day);
  }
}

function goTo(player: Player, { positionMs, rate, loop }: PracticePlace): void {
  player.setLoop(loop);
  player.setRate(rate);
  player.seek(positionMs);
}
