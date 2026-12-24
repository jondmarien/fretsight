import { expect, test } from "bun:test";
import { SharedSongSchema } from "@fretsight/schema";
import { toSharedSong } from "../src/index.ts";
import { loadDemo } from "./support.ts";

test("shares exactly the allow-listed fields", () => {
  const shared = toSharedSong(loadDemo());
  expect(SharedSongSchema.parse(shared)).toEqual(shared);
  expect(Object.keys(shared).sort()).toEqual([
    "arrangements",
    "artist",
    "bars",
    "capo",
    "chords",
    "key",
    "sections",
    "suggestions",
    "tempoBpm",
    "title",
    "tuning",
  ]);
  expect(shared.key).toEqual({ tonic: "A", mode: "major" });
  expect(shared.arrangements).toEqual(loadDemo().arrangements);
});

test("drops fields nobody decided to share, at every depth", () => {
  const song = loadDemo();
  const leak = (target: object): void => void Object.assign(target, { ownerId: "leaked" });
  const bar = song.arrangements[0]!.bars[1]!;
  [
    song,
    song.key!,
    song.bars[0]!,
    song.sections[0]!,
    song.chords[0]!,
    song.tuning,
    song.suggestions[0]!,
    song.suggestions[0]!.tuning,
    song.arrangements[0]!,
    bar,
    bar.beats[0]!,
    bar.beats[0]!.notes[0]!,
  ].forEach(leak);
  expect(JSON.stringify(toSharedSong(song))).not.toContain("leaked");
});

test("has no key when the song has none", () =>
  expect(toSharedSong({ ...loadDemo(), key: null }).key).toBeNull());
