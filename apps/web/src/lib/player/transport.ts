export type TransportEvent = "play" | "pause" | "seeked" | "ended" | "ready" | "error";

/** Anything with a clock and a play button: our own tracks, or the YouTube player. */
export interface Transport {
  readonly durationMs: number;
  readonly positionMs: number;
  readonly playing: boolean;
  /** Speeds this source can play. Null = any. */
  readonly rates: readonly number[] | null;
  play(): Promise<void>;
  pause(): void;
  seek(ms: number): void;
  setRate(rate: number): void;
  setVolume(volume: number): void;
  subscribe(listener: (event: TransportEvent) => void): () => void;
  destroy(): void;
}

export class TransportListeners {
  readonly #listeners = new Set<(event: TransportEvent) => void>();

  subscribe(listener: (event: TransportEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  emit(event: TransportEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  clear(): void {
    this.#listeners.clear();
  }
}
