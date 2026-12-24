/** A coarse report this far from our estimate is a real jump, not reporting lag. */
const JUMP_MS = 250;
/** Share of a small error corrected per report, so the cursor never twitches. */
const CORRECTION = 0.25;

/** Turns occasional position reports into a smooth position. All times in ms. */
export class MediaClock {
  readonly #now: () => number;
  #mediaMs = 0;
  #at: number;
  #rate = 1;
  #running = false;

  constructor(now: () => number) {
    this.#now = now;
    this.#at = now();
  }

  read(): number {
    if (!this.#running) return this.#mediaMs;
    return this.#mediaMs + (this.#now() - this.#at) * this.#rate;
  }

  sample(mediaMs: number): void {
    const estimate = this.read();
    const error = mediaMs - estimate;
    const smooth = this.#running && Math.abs(error) < JUMP_MS;
    this.jump(smooth ? estimate + error * CORRECTION : mediaMs);
  }

  jump(mediaMs: number): void {
    this.#mediaMs = mediaMs;
    this.#at = this.#now();
  }

  setRate(rate: number): void {
    this.jump(this.read());
    this.#rate = rate;
  }

  setRunning(running: boolean): void {
    this.jump(this.read());
    this.#running = running;
  }
}
