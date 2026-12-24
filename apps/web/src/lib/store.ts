export interface ReadableStore<T> {
  get(): T;
  subscribe: (listener: () => void) => () => void;
}

export interface Store<T> extends ReadableStore<T> {
  /** Merges the given fields. Listeners run only when something changed. */
  patch(fields: Partial<T>): void;
}

/** Small observable state holder, so player and editing logic stay free of React. */
export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    patch(fields) {
      const changed = (Object.keys(fields) as (keyof T)[]).some(
        (key) => !Object.is(state[key], fields[key]),
      );
      if (!changed) return;
      state = { ...state, ...fields };
      for (const listener of listeners) listener();
    },
  };
}
