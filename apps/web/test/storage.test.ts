import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { savedAudibleVolume, savedVolume, saveVolume } from "../src/lib/player/volume.ts";
import { savedFlag, saveFlag } from "../src/lib/saved-flag.ts";
import { clampScale, savedScale, saveScale } from "../src/lib/score/scale.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

function define(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { configurable: true, value });
}
function restore(name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else Reflect.deleteProperty(globalThis, name);
}

/** What a browser gives a page, or refuses to give in some private windows. */
function useStorage(blocked = false): Map<string, string> {
  const kept = new Map<string, string>();
  const refuse = (): never => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  define("localStorage", {
    getItem: blocked ? refuse : (key: string) => kept.get(key) ?? null,
    setItem: blocked ? refuse : (key: string, value: string) => void kept.set(key, value),
  });
  return kept;
}

beforeEach(() => define("window", { innerWidth: 1280 }));
afterEach(() => {
  restore("localStorage", original);
  restore("window", originalWindow);
});

describe("the volume", () => {
  test("starts at full, is kept, and a mute remembers what to go back to", () => {
    useStorage();
    expect([savedVolume(), savedAudibleVolume()]).toEqual([1, 1]);
    saveVolume(0.3);
    saveVolume(0);
    expect([savedVolume(), savedAudibleVolume()]).toEqual([0, 0.3]);
  });
  test("nonsense in the storage never makes it loud or silent by surprise", () => {
    const kept = useStorage();
    for (const value of ["7", "-1", "loud", "NaN"]) {
      kept.set("fretsight-volume", value);
      expect(savedVolume()).toBe(1);
    }
    kept.set("fretsight-volume-audible", "0");
    expect(savedAudibleVolume()).toBe(1);
  });
});

test("a switch stays the way it was left, and is off until then", () => {
  useStorage();
  expect(savedFlag("diagrams")).toBe(false);
  saveFlag("diagrams", true);
  expect([savedFlag("diagrams"), savedFlag("another")]).toEqual([true, false]);
  saveFlag("diagrams", false);
  expect(savedFlag("diagrams")).toBe(false);
});

test("the size of the tab stays readable, and starts smaller on a phone", () => {
  const kept = useStorage();
  expect(savedScale()).toBe(1.15);
  define("window", { innerWidth: 390 });
  expect(savedScale()).toBe(0.85);
  saveScale(1.45);
  expect(savedScale()).toBe(1.45);
  kept.set("fretsight-tab-size", "40");
  expect(savedScale()).toBe(clampScale(40));
  expect(clampScale(40)).toBeLessThan(2);
  expect(clampScale(0.01)).toBeGreaterThan(0.5);
});

test("a browser that blocks storage breaks nothing", () => {
  useStorage(true);
  saveVolume(0.5);
  saveFlag("diagrams", true);
  saveScale(1.3);
  expect([savedVolume(), savedAudibleVolume(), savedFlag("diagrams"), savedScale()]).toEqual([
    1,
    1,
    false,
    1.15,
  ]);
});
