import { describe, expect, test } from "bun:test";
import { model } from "@coderline/alphatab";
import { barTicks, findSongProblems, type SongAnalysis, type TabNote } from "@fretsight/schema";
import {
  noteAt,
  toAlphaTex,
  toFlatSyncPoints,
  toSharedSong,
  TUNING_PRESETS,
} from "../src/index.ts";
import { randomSong } from "./random-song.ts";
import { heardNotes, loadDemo, parseTex, writtenNotes } from "./support.ts";

/** Parses the song and checks that alphaTab holds the same music, note by note. */
function expectSameMusic(song: SongAnalysis): model.Score {
  const score = parseTex(toAlphaTex(song));
  expect(score.tracks.map((t) => t.name)).toEqual(song.arrangements.map((a) => a.name));
  expect(score.masterBars.map((b) => b.calculateDuration())).toEqual(song.bars.map(barTicks));

  score.tracks.forEach((track, index) => {
    const staff = track.staves[0]!;
    expect(staff.capo).toBe(song.capo);
    expect(staff.stringTuning.tunings).toEqual(song.tuning.strings);
    expect(staff.stringTuning.name).toBe(song.tuning.name);
    expect(heardNotes(track)).toEqual(writtenNotes(song, index));

    for (const bar of staff.bars) {
      let end = 0;
      for (const beat of bar.voices[0]!.beats) {
        expect(beat.playbackStart).toBe(end);
        end += beat.playbackDuration;
        for (const note of beat.notes) {
          const position = { bar: bar.index, beat: beat.index, string: note.string };
          const found = noteAt(song, song.arrangements[index]!.id, position);
          expect(found).toMatchObject({ string: 7 - note.string, fret: note.fret });
        }
      }
      expect(end).toBe(barTicks(song.bars[bar.index]!));
    }
  });
  return score;
}

/** The demo with one bar of 4/4 (or `meter`) that holds exactly these beats. */
function oneBar(
  beats: { tick: number; ticks: number; notes?: Partial<TabNote>[]; strum?: "down" | "up" }[],
  meter: [number, 2 | 4 | 8 | 16] = [4, 4],
): SongAnalysis {
  const song = loadDemo();
  const [numerator, denominator] = meter;
  const beatsMs = Array.from({ length: numerator }, (_, i) => i * 500);
  song.capo = 0;
  song.bars = [
    {
      index: 0,
      startMs: 0,
      endMs: numerator * 500,
      beatsMs,
      numerator,
      denominator,
      filler: false,
    },
  ];
  song.syncPoints = [
    { barIndex: 0, position: 0, ms: 0 },
    { barIndex: 0, position: 1, ms: numerator * 500 },
  ];
  song.sections = [];
  song.chords = [];
  const bar = {
    index: 0,
    beats: beats.map(({ tick, ticks, notes = [{}], strum }, b) => ({
      id: `b${b}`,
      tick,
      durationTicks: ticks,
      strum: strum ?? null,
      notes: notes.map((given, n): TabNote => {
        const string = given.string ?? n + 1;
        const fret = given.fret ?? 0;
        return {
          id: `n${b}-${n}`,
          midi: song.tuning.strings[string - 1]! + fret,
          confidence: 1,
          finger: null,
          technique: null,
          letRing: false,
          edited: false,
          ...given,
          string,
          fret,
        };
      }),
    })),
  };
  song.arrangements = song.arrangements.map((a) => ({ ...a, bars: [bar] }));
  expect(findSongProblems(song)).toEqual([]);
  return song;
}

const beatsOf = (song: SongAnalysis): model.Beat[] =>
  expectSameMusic(song).tracks[0]!.staves[0]!.bars[0]!.voices[0]!.beats;
/** Written values such as `4.` for a dotted quarter; rests start with `r`. */
const symbols = (song: SongAnalysis): string =>
  beatsOf(song)
    .map((b) => `${b.isRest ? "r" : ""}${b.duration}${".".repeat(b.dots)}`)
    .join(" ");

describe("toAlphaTex round trip through alphaTab", () => {
  test("keeps the demo song", () => {
    const score = expectSameMusic(loadDemo());
    expect(score.title).toBe("Porch Light");
    expect(score.artist).toBe("Fretsight Demo");
    expect(score.tempo).toBe(96);
    expect(score.masterBars.map((b) => b.section?.text ?? null).filter(Boolean)).toEqual([
      "Intro",
      "Verse",
      "Chorus",
      "Outro",
    ]);
  });

  for (const tuning of TUNING_PRESETS)
    test.each([0, 5])(`keeps pitches in ${tuning.name} with capo %p`, (capo) => {
      const song = { ...loadDemo(), tuning, capo };
      for (const note of song.arrangements.flatMap((a) =>
        a.bars.flatMap((b) => b.beats.flatMap((beat) => beat.notes)),
      ))
        note.midi = tuning.strings[note.string - 1]! + capo + note.fret;
      expectSameMusic(song);
    });

  test("keeps 200 random songs in every meter", () => {
    for (let seed = 0; seed < 200; seed++) {
      const song = randomSong(seed);
      expect({ seed, problems: findSongProblems(song) }).toEqual({ seed, problems: [] });
      expectSameMusic(song);
    }
  });

  test("keeps music that is finer than the sixteenth grid", () => {
    for (let seed = 0; seed < 20; seed++) expectSameMusic(randomSong(seed, 15));
  });
});

describe("note values", () => {
  test.each([
    [240, "16 r8. r4 r2"],
    [480, "8 r8 r4 r2"],
    [720, "8. r16 r4 r2"],
    [960, "4 r4 r2"],
    [1200, "4 16 r16 r8 r2"],
    [1440, "4. r8 r2"],
    [1920, "2 r2"],
    [2400, "2 8 r8 r4"],
    [2880, "2. r4"],
    [3360, "2 4. r8"],
    [3840, "1"],
  ])("writes %p ticks from the start of 4/4 as %p", (ticks, expected) => {
    // Rests in 4/4 are never dotted, so that the beats stay visible.
    const plain = expected.replace("r8.", "r16 r8");
    expect(symbols(oneBar([{ tick: 0, ticks }]))).toBe(plain);
  });

  test("groups rests by three eighths in 6/8", () =>
    expect(symbols(oneBar([{ tick: 0, ticks: 480 }], [6, 8]))).toBe("8 r4 r4."));

  test("does not hide the second group of 6/8 inside a half rest", () =>
    expect(symbols(oneBar([{ tick: 1920, ticks: 960 }], [6, 8]))).toBe("r4. r8 4"));

  test("writes an empty bar as one whole rest in any meter", () => {
    expect(symbols(oneBar([]))).toBe("r1");
    expect(symbols(oneBar([], [7, 8]))).toBe("r1");
  });

  test("ties a note longer than any single value", () =>
    expect(symbols(oneBar([{ tick: 0, ticks: 4800 }], [5, 4]))).toBe("1 4"));
});

describe("chords", () => {
  const withChords = (song: SongAnalysis, chords: [number, number, string][]): SongAnalysis => ({
    ...song,
    chords: chords.map(([tick, durationTicks, symbol], i) => ({
      id: `c${i}`,
      bar: 0,
      tick,
      durationTicks,
      symbol,
      confidence: 1,
      shape: [0, 1, 0, 2, 3, null],
      edited: false,
    })),
  });
  const names = (song: SongAnalysis): [number, string][] =>
    beatsOf(song).flatMap((b) => (b.chord ? [[b.playbackStart, b.chord.name]] : []));

  test("divides a held note where the chord changes, with a tie", () => {
    const song = withChords(oneBar([{ tick: 0, ticks: 3840 }]), [
      [0, 1920, "C"],
      [1920, 1920, "F"],
    ]);
    expect(symbols(song)).toBe("2 2");
    expect(names(song)).toEqual([
      [0, "C"],
      [1920, "F"],
    ]);
  });

  test("prints a chord again only after a change or a gap", () => {
    const song = withChords(oneBar([]), [
      [0, 960, "C"],
      [960, 960, "C"],
      [2880, 960, "C"],
    ]);
    expect(names(song)).toEqual([
      [0, "C"],
      [2880, "C"],
    ]);
  });

  test("prints a held chord again where a section starts", () => {
    // The verse ends and the chorus starts (bar 9) on the same chord.
    const { bars } = parseTex(toAlphaTex(loadDemo())).tracks[0]!.staves[0]!;
    const first = (bar: number): string | undefined => bars[bar]!.voices[0]!.beats[0]!.chord?.name;
    expect([first(8), first(9), first(10)]).toEqual(["C", "C", "G"]);
  });

  test("names chords by the shape under the capo and draws that shape", () => {
    const staff = parseTex(toAlphaTex(loadDemo())).tracks[0]!.staves[0]!;
    const chords = [...staff.chords!.values()];
    expect(chords.map((c) => c.name)).toEqual(["G", "D", "Em", "C"]);
    expect(chords[1]!.strings).toEqual([2, 3, 2, 0, -1, -1]);
    expect(chords.every((c) => c.firstFret === 1)).toBe(true);
  });

  test("starts a diagram up the neck at its lowest fret", () => {
    const song = withChords(oneBar([]), [[0, 3840, "Bm"]]);
    song.chords[0]!.shape = [7, 7, 7, 9, 9, 7];
    const [chord] = parseTex(toAlphaTex(song)).tracks[0]!.staves[0]!.chords!.values();
    expect(chord!.firstFret).toBe(7);
  });
});

describe("performance marks", () => {
  test("writes picking fingers and let ring", () => {
    const fingers = (["p", "i", "m", "a"] as const).map((finger) => ({ finger, letRing: true }));
    const [beat] = beatsOf(oneBar([{ tick: 0, ticks: 3840, notes: fingers }]));
    const { Thumb, IndexFinger, MiddleFinger, AnnularFinger } = model.Fingers;
    const written = [...beat!.notes].sort((a, b) => b.string - a.string);
    expect(written.map((n) => n.rightHandFinger)).toEqual([
      Thumb,
      IndexFinger,
      MiddleFinger,
      AnnularFinger,
    ]);
    expect(written.every((n) => n.isLetRing)).toBe(true);
  });

  test("writes strums once, on the first symbol of a tied chord", () => {
    const beats = beatsOf(
      oneBar([
        { tick: 0, ticks: 1200, notes: [{}, {}, {}], strum: "down" },
        { tick: 1920, ticks: 960, notes: [{}, {}], strum: "up" },
        { tick: 2880, ticks: 960, notes: [], strum: "up" },
      ]),
    ).filter((b) => !b.isRest);
    expect(beats.map((b) => b.brushType)).toEqual([
      model.BrushType.BrushDown,
      model.BrushType.None,
      model.BrushType.BrushUp,
    ]);
    expect(beats.map((b) => b.pickStroke)).toEqual([
      model.PickStroke.Down,
      model.PickStroke.None,
      model.PickStroke.Up,
    ]);
  });

  test("starts hammer-ons, pull-offs and slides on the note before", () => {
    const line = [
      { fret: 0 },
      { fret: 2, technique: "hammer" as const },
      { fret: 0, technique: "pull" as const },
      { fret: 5, technique: "slide" as const },
    ];
    const notes = beatsOf(
      oneBar(line.map((note, i) => ({ tick: i * 960, ticks: 960, notes: [note] }))),
    ).map((b) => b.notes[0]!);
    expect(notes.map((n) => n.isHammerPullOrigin)).toEqual([true, true, false, false]);
    expect(notes[1]!.hammerPullOrigin).toBe(notes[0]!);
    expect(notes[2]!.slideOutType).toBe(model.SlideOutType.Legato);
    expect(notes[2]!.slideTarget).toBe(notes[3]!);
  });

  test("a slide with nothing before it comes from below", () => {
    const [beat] = beatsOf(
      oneBar([{ tick: 0, ticks: 3840, notes: [{ fret: 5, technique: "slide" }] }]),
    );
    expect(beat!.notes[0]!.slideInType).toBe(model.SlideInType.IntoFromBelow);
  });

  test("writes bends, muting and harmonics", () => {
    const [bend, mute, harmonic] = beatsOf(
      oneBar(
        (["bend", "mute", "harmonic"] as const).map((technique, i) => ({
          tick: i * 960,
          ticks: 960,
          notes: [{ fret: 12, technique }],
        })),
      ),
    ).map((b) => b.notes[0]!);
    expect(bend!.hasBend).toBe(true);
    expect(mute!.isPalmMute).toBe(true);
    expect(harmonic!.harmonicType).toBe(model.HarmonicType.Natural);
  });
});

describe("document", () => {
  test.each([
    'Say "hi" \\ bye',
    '\\track "x" | 0.1 // } ) \'',
    "trailing backslash \\",
    "Æther 夜 🎸 \u202e",
    "%TITLE%",
  ])("keeps hostile text %p as plain text", (text) => {
    const song = loadDemo();
    song.title = text;
    song.artist = text;
    song.tuning = { ...song.tuning, name: text };
    song.sections[0]!.name = text;
    song.arrangements[0]!.name = text;
    const score = expectSameMusic(song);
    expect([score.title, score.artist, score.masterBars[0]!.section!.text]).toEqual([
      text,
      text,
      text,
    ]);
  });

  test("turns control characters into spaces", () => {
    const score = parseTex(toAlphaTex({ ...loadDemo(), title: "a\u0000b\r\nc\td" }));
    expect(score.title).toBe("a b c d");
  });

  test("writes the chosen arrangements in the given order", () => {
    const tex = toAlphaTex(loadDemo(), ["simple-strumming", "original"]);
    const score = parseTex(tex);
    expect(score.tracks.map((t) => t.name)).toEqual(["Simple strumming", "Original"]);
    expect(heardNotes(score.tracks[1]!)).toEqual(writtenNotes(loadDemo(), 0));
  });

  test("rejects an empty choice", () =>
    expect(() => toAlphaTex(loadDemo(), [])).toThrow("at least one arrangement"));

  test("carries the sync points, with the offset", () => {
    const song = { ...loadDemo(), syncOffsetMs: 120.5 };
    expect(parseTex(toAlphaTex(song)).exportFlatSyncPoints()).toEqual(toFlatSyncPoints(song));
  });

  test("renders a shared song, which has no sync points", () => {
    const song = loadDemo();
    const score = parseTex(toAlphaTex(toSharedSong(song)));
    expect(heardNotes(score.tracks[0]!)).toEqual(writtenNotes(song, 0));
    expect(score.exportFlatSyncPoints()).toEqual([]);
  });
});
