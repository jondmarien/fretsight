import { describe, expect, test } from "bun:test";
import { formatBytes, formatSigned, formatTime, safeFileName } from "../src/lib/format.ts";
import { titleFromFileName } from "../src/lib/format.ts";
import { MediaClock } from "../src/lib/player/media-clock.ts";
import { hintFor, levelOf, pickRecordingType } from "../src/lib/record/level.ts";
import { type KeyPress, ownsKey, shortcutFor } from "../src/lib/shortcuts.ts";

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("shortcuts", () => {
  test("cover what a player needs with one hand", () => {
    expect(shortcutFor(press(" "))).toEqual({ type: "togglePlay" });
    expect(shortcutFor(press("ArrowLeft"))).toEqual({ type: "stepBar", direction: -1 });
    expect(shortcutFor(press("L", { shiftKey: true }))).toEqual({ type: "toggleLoop" });
    expect(shortcutFor(press("]"))).toEqual({ type: "nudgeRate", direction: 1 });
    expect(shortcutFor(press("a"))).toEqual({ type: "toggleCoach" });
    expect(shortcutFor(press("3"))).toEqual({ type: "selectSource", index: 2 });
  });
  test("leave browser shortcuts alone", () => {
    expect(shortcutFor(press("l", { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(press("1", { metaKey: true }))).toBeNull();
    expect(shortcutFor(press("ArrowLeft", { altKey: true }))).toBeNull();
  });
  test("work on keyboards that need AltGr for brackets", () => {
    expect(shortcutFor(press("[", { ctrlKey: true, altKey: true }))).toEqual({
      type: "nudgeRate",
      direction: -1,
    });
  });
  test("undo and redo on every platform", () => {
    expect(shortcutFor(press("z", { metaKey: true }))).toEqual({ type: "undo" });
    expect(shortcutFor(press("Z", { ctrlKey: true, shiftKey: true }))).toEqual({ type: "redo" });
    expect(shortcutFor(press("y", { ctrlKey: true }))).toEqual({ type: "redo" });
  });
});

describe("formatting", () => {
  test("times, sizes and signs", () => {
    expect([0, 61_999, 600_000].map(formatTime)).toEqual(["0:00", "1:01", "10:00"]);
    expect([10, 1_500_000, 209_715_200].map(formatBytes)).toEqual(["1 KB", "1.4 MB", "200 MB"]);
    expect([-20, 0, 5].map(formatSigned)).toEqual(["\u221220", "0", "+5"]);
  });
  test("file names are legal on Windows", () => {
    expect(safeFileName('AC/DC: "Live"?.')).toBe("AC DC Live");
    expect(safeFileName("con")).toBe("con song");
    expect(safeFileName("???")).toBe("song");
  });
  test("titles come from file names without the extension", () => {
    expect(titleFromFileName("my_song  (demo).mp3")).toBe("my song (demo)");
    expect(titleFromFileName("Mr. Jones")).toBe("Mr. Jones");
    expect(titleFromFileName(".wav")).toBe("Untitled song");
  });
});

describe("MediaClock", () => {
  test("moves smoothly between coarse reports and corrects small errors gently", () => {
    let now = 0;
    const clock = new MediaClock(() => now);
    clock.sample(1000);
    clock.setRunning(true);
    now = 200;
    expect(clock.read()).toBe(1200);
    clock.sample(1160);
    expect(clock.read()).toBe(1190);
  });
  test("follows a real jump at once, and the speed", () => {
    let now = 0;
    const clock = new MediaClock(() => now);
    clock.setRunning(true);
    clock.setRate(0.5);
    clock.sample(30_000);
    now = 100;
    expect(clock.read()).toBe(30_050);
    clock.setRunning(false);
    now = 900;
    expect(clock.read()).toBe(30_050);
  });
});

describe("recording level", () => {
  test("silence is empty, full scale is full, and quiet playing is visible", () => {
    expect(levelOf(new Float32Array(64))).toBe(0);
    expect(levelOf(new Float32Array(64).fill(1))).toBe(1);
    const quiet = levelOf(new Float32Array(64).fill(0.01));
    expect(quiet).toBeGreaterThan(0.2);
    expect(quiet).toBeLessThan(0.35);
  });
  test("hints match what to do about it", () => {
    expect([0.1, 0.6, 0.98].map(hintFor)).toEqual(["quiet", "good", "loud"]);
  });
  test("takes the first format the browser supports", () => {
    expect(pickRecordingType((type) => type.startsWith("audio/mp4"))).toContain("audio/mp4");
    expect(pickRecordingType(() => false)).toBeNull();
  });
});

describe("who gets a key press", () => {
  /** Only what `ownsKey` asks an element. */
  const element = (tag: string, type?: string, inside = false): Element =>
    ({
      closest: () => (inside ? {} : null),
      matches: (selector: string) => selector.split(",").some((part) => part.trim() === tag),
      getAttribute: () => type ?? null,
    }) as unknown as Element;

  test("typing beats playing", () => {
    for (const field of [element("textarea"), element("input"), element("input", "text")])
      expect(ownsKey(field, "l", false)).toBe(true);
    expect(ownsKey(element("div", undefined, true), "l", false)).toBe(true);
    expect(ownsKey(null, "l", false)).toBe(false);
    expect(ownsKey(element("div"), "l", false)).toBe(false);
  });
  test("a slider only keeps the keys that move it", () => {
    const slider = element("input", "range");
    expect(["ArrowLeft", "Home", "End"].map((key) => ownsKey(slider, key, false))).toEqual([
      true,
      true,
      true,
    ]);
    expect([" ", "l"].map((key) => ownsKey(slider, key, false))).toEqual([false, false]);
  });
  test("space plays after a mouse click on a button, and presses it for keyboard users", () => {
    expect(ownsKey(element("button"), " ", false)).toBe(false);
    expect(ownsKey(element("button"), " ", true)).toBe(true);
    expect(ownsKey(element("button"), "l", true)).toBe(false);
  });
});
