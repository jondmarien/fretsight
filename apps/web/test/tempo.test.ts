import { expect, test } from "bun:test";
import { clampRate } from "../src/lib/player/player.ts";
import { tempoAt } from "../src/lib/player/tempo.ts";

test("the tempo follows the speed, with the difference to the song's own", () => {
  expect(tempoAt(76.92, 1)).toEqual({ bpm: 77, change: "" });
  expect(tempoAt(76.92, 0.9)).toEqual({ bpm: 69, change: "−8" });
  expect(tempoAt(100, 1.05)).toEqual({ bpm: 105, change: "+5" });
});

test("every whole tempo that can be typed is the one that is played", () => {
  for (const song of [71.43, 160, 233])
    for (let bpm = Math.ceil(song * 0.5); bpm <= song * 1.25; bpm++)
      expect(tempoAt(song, clampRate(bpm / song, null)).bpm).toBe(bpm);
});
