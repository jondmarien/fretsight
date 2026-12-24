/** Wakes long-polling lease requests when a job is queued. */
export class JobSignal {
  #waiters = new Set<() => void>();
  #closed = false;

  get closed(): boolean {
    return this.#closed;
  }

  notify(): void {
    for (const wake of this.#waiters) wake();
  }

  /** Ends every wait, now and later, so the server can stop without sitting out the long polls. */
  close(): void {
    this.#closed = true;
    this.notify();
  }

  /** Resolves on the next `notify`, after `ms`, or when `abort` fires. */
  async wait(ms: number, abort: AbortSignal): Promise<void> {
    if (this.#closed || abort.aborted) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, ms);
    this.#waiters.add(resolve);
    abort.addEventListener("abort", () => resolve(), { once: true });
    try {
      await promise;
    } finally {
      clearTimeout(timer);
      this.#waiters.delete(resolve);
    }
  }
}
