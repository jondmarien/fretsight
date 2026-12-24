import { useSyncExternalStore } from "react";
import type { ReadableStore } from "./store.ts";

/** Re-renders only when the selected value changes. Select a primitive or a stable reference. */
export function useStore<T, S>(store: ReadableStore<T>, select: (state: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
