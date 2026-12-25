import { applyEdits, shapeMatches } from "@fretsight/score";
import { describe, expect, test } from "bun:test";
import {
  beatsUntil,
  chordTrack,
  lastChangeBefore,
  nextChangeAfter,
  spanIndexAt,
} from "../src/lib/chord-track.ts";
import {
  fingeringOf,
  shapeFor,
  shownSymbol,
  songChords,
  soundingSymbol,
  spokenChord,
  spokenShape,
  symbolWidth,
} from "../src/lib/chords.ts";
import { timelineOf } from "../src/lib/player/song-timeline.ts";
import { firstChangedBar, renderHints } from "../src/lib/score/first-change.ts";
import { demoSong } from "./demo-song.ts";

describe("now and next", () => {
  const song = demoSong();
  const spans = chordTrack(song);

  test("nothing sounds in the lead-in, and the first chord is coming up", () => {
    expect(spanIndexAt(spans, 500)).toBe(-1);
    expect(nextChangeAfter(spans, 500)).toBe(0);
  });
  test("finds the chord at a moment of the recording", () => {
    expect(spans[spanIndexAt(spans, 1250)]?.chord.symbol).toBe("A");
    expect(spans[spanIndexAt(spans, 3800)]?.chord.symbol).toBe("E");
  });
  test("a repeated chord is not announced as a change", () => {
    const secondLast = spans.find((s) => s.chord.bar === 8);
    const next = spans[nextChangeAfter(spans, (secondLast?.startMs ?? 0) + 10)];
    expect(next?.chord).toMatchObject({ bar: 10, symbol: "A" });
  });
  test("looks back to the last different chord", () => {
    const [first, second] = spans;
    expect(lastChangeBefore(spans, 500)).toBe(-1);
    expect(lastChangeBefore(spans, first!.startMs + 10)).toBe(-1);
    expect(lastChangeBefore(spans, second!.startMs + 10)).toBe(0);
    // Bar 8 repeats a chord, so the one before it is further back.
    const repeat = spans.findIndex((s) => s.chord.bar === 8);
    const before = spans[lastChangeBefore(spans, spans[repeat]!.startMs + 10)];
    expect(before?.chord.symbol).not.toBe(spans[repeat]!.chord.symbol);
    // Once the music is over, the last chord is the one that was just played.
    expect(lastChangeBefore(spans, 999_000)).toBe(spans.length - 1);
  });
  test("a rest is never the chord before", () => {
    const [g, rest] = spans.slice(-2).map((span, i) => ({
      ...span,
      startMs: i * 1000,
      endMs: (i + 1) * 1000,
      chord: { ...span.chord, symbol: i === 0 ? "G" : "N.C." },
    }));
    const ending = [g!, rest!];
    // During the rest, right at its end, and long after it.
    expect([1500, 2000, 9000].map((ms) => lastChangeBefore(ending, ms))).toEqual([0, 0, 0]);
  });
  test("after the last chord there is none", () => {
    expect(nextChangeAfter(spans, 41_000)).toBe(-1);
  });
  test("counts down the beats to a change", () => {
    const { beats } = timelineOf(song);
    expect([1250, 1900, 3700].map((ms) => beatsUntil(beats, ms, 3750))).toEqual([4, 3, 1]);
  });
  test("moves with the sync offset", () => {
    const late = applyEdits(song, [{ type: "setSyncOffset", ms: 100 }]);
    expect(chordTrack(late)[0]?.startMs).toBe(1350);
    expect(timelineOf(late).bars[1]?.startMs).toBe(1350);
  });
});

describe("chord names", () => {
  test("with a capo, shows the shape and stores the sound", () => {
    expect(shownSymbol({ capo: 2 }, "A")).toBe("G");
    expect(soundingSymbol({ capo: 2 }, "Em7/D")).toBe("F#m7/E");
    expect(soundingSymbol({ capo: 2 }, "N.C.")).toBe("N.C.");
  });
  test("are read out as words", () => {
    expect(spokenChord("F#m7/C#")).toBe("F sharp minor 7 over C sharp");
    expect(spokenChord("Bb")).toBe("B flat");
    expect(spokenChord("Cmaj7")).toBe("C major 7");
    expect(spokenChord("N.C.")).toBe("No chord");
  });
  test("lists the song's chords by how often they come", () => {
    expect(songChords(demoSong())).toHaveLength(4);
  });
});

describe("chord shapes", () => {
  test("an edited chord borrows the shape of the same chord elsewhere", () => {
    const song = applyEdits(demoSong(), [{ type: "setChord", chordId: "c-1", symbol: "E" }]);
    const edited = song.chords.find((c) => c.id === "c-1");
    const other = song.chords.find((c) => c.id === "c-2");
    expect(edited?.shape).toBeNull();
    expect(edited && shapeFor(song, edited)).toEqual(other?.shape ?? null);
  });
  test("a chord that is new to the song gets the usual shape for its tuning and capo", () => {
    const song = applyEdits(demoSong(), [{ type: "setChord", chordId: "c-1", symbol: "Cm7b5" }]);
    const edited = song.chords.find((c) => c.id === "c-1")!;
    const shape = shapeFor(song, edited);
    expect(edited.shape).toBeNull();
    expect(shape && shapeMatches(shape, "Cm7b5", song.tuning, song.capo)).toBe(true);
  });
  test("an unknown chord and a rest have no diagram instead of a wrong one", () => {
    const song = demoSong();
    const chord = { ...song.chords[0]!, shape: null };
    expect(shapeFor(song, { ...chord, symbol: "Czz" })).toBeNull();
    expect(shapeFor(song, { ...chord, symbol: "N.C." })).toBeNull();
  });
  test("open shapes start at the nut, high ones at their lowest fret", () => {
    expect(fingeringOf([3, 0, 0, 0, 2, 3])).toEqual({
      baseFret: 0,
      frets: [3, 2, 0, 0, 0, 3],
      rows: 4,
    });
    expect(fingeringOf([7, 7, 7, 9, 9, 7])).toMatchObject({ baseFret: 7, rows: 4 });
  });
  test("are read out low string first", () => {
    expect(spokenShape([0, 1, 0, 2, 3, null])).toBe("x32010");
    expect(spokenShape([10, 10, 11, 12, 12, 10])).toBe("10-12-12-11-10-10");
  });
});

test("long symbols are known to be wider, so that they can be set smaller", () => {
  const widths = ["G", "Em", "Bm7b5", "Abmaj7#11/E"].map(symbolWidth);
  expect(widths).toEqual(widths.toSorted((a, b) => a - b));
  expect(symbolWidth("G")).toBeLessThan(1);
  expect(symbolWidth("Abmaj7#11/E")).toBeGreaterThan(5);
});

test("no symbol is wider than expected, or it would push the diagram out of its card", () => {
  // As measured in the browser, in em.
  const measured = { G: 0.92, "A#m": 2, "F#/A#": 2.4, "C#m7b5": 3.2 };
  for (const [symbol, width] of Object.entries(measured))
    expect(symbolWidth(symbol)).toBeGreaterThanOrEqual(width);
});

describe("firstChangedBar", () => {
  const song = demoSong();
  test("a sync nudge draws nothing", () => {
    const after = applyEdits(song, [{ type: "setSyncOffset", ms: 30 }]);
    expect(firstChangedBar(song, after, "original")).toBeNull();
  });
  test("a moved note redraws from its bar, and only in its arrangement", () => {
    const beat = song.arrangements.find((a) => a.id === "original")?.bars[5]?.beats[1];
    const note = beat?.notes[0];
    if (!note) throw new Error("the fixture changed");
    const after = applyEdits(song, [
      {
        type: "setNote",
        arrangement: "original",
        noteId: note.id,
        string: note.string,
        fret: note.fret + 1,
      },
    ]);
    expect(firstChangedBar(song, after, "original")).toBe(5);
    expect(firstChangedBar(song, after, "simple-picking")).toBeNull();
  });
  test("a renamed section redraws from that section", () => {
    const section = song.sections[2];
    if (!section) throw new Error("the fixture changed");
    const after = applyEdits(song, [
      { type: "renameSection", sectionId: section.id, name: "Bridge" },
    ]);
    expect(firstChangedBar(song, after, "original")).toBe(section.startBar);
  });
  test("another tuning redraws everything", () => {
    const after = { ...song, tuning: { ...song.tuning, id: "custom" } };
    expect(firstChangedBar(song, after, "original")).toBe(0);
  });
  test("alphaTab is told to keep the lines above the music only when they are the same", () => {
    // It keeps them as soon as it is given a bar, even bar 0, and then still names the old tuning.
    expect(renderHints(0)).toEqual({ reuseViewport: true });
    expect(renderHints(5)).toEqual({ reuseViewport: true, firstChangedMasterBar: 5 });
  });
});
