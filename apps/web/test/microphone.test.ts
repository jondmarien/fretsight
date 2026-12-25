import { afterEach, describe, expect, test } from "bun:test";
import { pluckString } from "../src/lib/player/pluck.ts";
import { levelOf } from "../src/lib/record/level.ts";
import { openMicrophone, problemFrom } from "../src/lib/record/microphone.ts";

const originals = ["window", "navigator"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
const define = (name: string, value: unknown): void =>
  void Object.defineProperty(globalThis, name, { configurable: true, value });
afterEach(() => {
  for (const [name, descriptor] of originals)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
});

const failure = (): Promise<unknown> =>
  openMicrophone().then(
    () => null,
    (error: unknown) => problemFrom(error),
  );

describe("opening the microphone", () => {
  test("asks for the plain sound, because speech processing ruins a guitar", async () => {
    let asked: MediaStreamConstraints | undefined;
    define("window", { isSecureContext: true });
    define("navigator", {
      mediaDevices: {
        getUserMedia: (constraints: MediaStreamConstraints) => {
          asked = constraints;
          return Promise.resolve({});
        },
      },
    });
    await openMicrophone();
    expect(asked).toEqual({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  });

  test("says when the page or the browser cannot have one", async () => {
    define("window", { isSecureContext: false });
    expect(await failure()).toBe("insecure");
    define("window", { isSecureContext: true });
    define("navigator", {});
    expect(await failure()).toBe("unsupported");
  });

  test("tells a refusal from a missing microphone", () => {
    const named = (name: string): string => problemFrom(new DOMException("", name));
    expect(["NotAllowedError", "SecurityError"].map(named)).toEqual(["denied", "denied"]);
    expect(["NotFoundError", "OverconstrainedError"].map(named)).toEqual(["missing", "missing"]);
    expect(named("NotReadableError")).toBe("failed");
    expect(problemFrom(new Error("something else"))).toBe("failed");
  });
});

test("the level falls with the loudness, down to nothing at 54 dB below full scale", () => {
  const { samples } = pluckString(45, 48_000);
  const block = samples.subarray(5000, 9096);
  const at = (db: number): number => {
    const rms = Math.sqrt(block.reduce((sum, v) => sum + v * v, 0) / block.length);
    return levelOf(block.map((v) => (v / rms) * 10 ** (db / 20)));
  };
  expect(at(-27)).toBeCloseTo(0.5, 3);
  expect(at(-46)).toBeLessThan(0.15);
  expect(at(-45)).toBeGreaterThan(0.15);
  expect(at(-60)).toBe(0);
});
