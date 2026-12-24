import type { ArrangementId, ChordEvent, Section, SongAnalysis } from "@fretsight/schema";
import { NO_CHORD, parseSymbol } from "@fretsight/score";
import { shownSymbol } from "../chords.ts";
import type { BarRange } from "../player/loop.ts";
import { barsText } from "./scope.ts";

type Song = Pick<SongAnalysis, "sections" | "chords" | "capo" | "key" | "tempoBpm" | "bars">;

/**
 * First questions that fit this song and what the player is looking at. They name chords the way the
 * player sees them, as shapes above the capo.
 */
export function suggestedQuestions(
  song: Song,
  arrangement: ArrangementId,
  range: BarRange | null,
): string[] {
  const section = range ? null : busiestSection(song.sections);
  const place = range ? placeName(song.sections, range) : section ? the(section.name) : "this song";
  const chords = chordsIn(song.chords, range ?? section);
  const change = commonestChange(song, chords);
  const colour = surprisingChord(song, chords);

  return [
    `Make ${place} easier to play`,
    arrangement === "simple-strumming"
      ? `Give ${place} a more interesting strumming pattern`
      : `Turn ${place} into Travis picking`,
    colour ? `Why does ${colour} work in ${place}?` : `What makes ${place} sound the way it does?`,
    change
      ? `How do I change from ${change[0]} to ${change[1]} without a gap?`
      : `How should I practise ${place} up to ${Math.round(song.tempoBpm)} BPM?`,
  ];
}

const the = (name: string): string =>
  /^(the|part|section)\b/i.test(name) ? name : `the ${lower(name)}`;
/** `Verse 2` reads as `the verse 2`. A name somebody made up, like `Dave's Solo`, stays as it is. */
const lower = (name: string): string =>
  /^[A-Z][a-z]+( \d+)?$/.test(name) ? name.toLowerCase() : name;

function placeName(sections: readonly Section[], range: BarRange): string {
  const match = sections.find((s) => s.startBar === range.startBar && s.endBar === range.endBar);
  return match ? the(match.name) : barsText(range);
}

/** The chorus if there is one, else whatever lasts longest. */
function busiestSection(sections: readonly Section[]): Section | null {
  const chorus = sections.find((s) => /chorus|refrain/i.test(s.name));
  const longest = [...sections].sort((a, b) => b.endBar - b.startBar - (a.endBar - a.startBar))[0];
  return chorus ?? longest ?? null;
}

const chordsIn = (chords: readonly ChordEvent[], range: BarRange | null): ChordEvent[] =>
  chords.filter(
    ({ bar, symbol }) =>
      symbol !== NO_CHORD && (!range || (bar >= range.startBar && bar < range.endBar)),
  );

function commonestChange(song: Song, chords: readonly ChordEvent[]): [string, string] | null {
  const counts = new Map<string, { pair: [string, string]; count: number }>();
  chords.forEach((chord, i) => {
    const next = chords[i + 1];
    if (!next || next.symbol === chord.symbol) return;
    const key = `${chord.symbol} ${next.symbol}`;
    const seen = counts.get(key);
    if (seen) seen.count++;
    else
      counts.set(key, {
        pair: [shownSymbol(song, chord.symbol), shownSymbol(song, next.symbol)],
        count: 1,
      });
  });
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.pair ?? null;
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pitchClass = (note: string): number =>
  ((SEMITONES[note.charAt(0)] ?? 0) +
    (note.endsWith("#") ? 1 : 0) -
    (note.endsWith("b") ? 1 : 0) +
    12) %
  12;
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

/** The chord a player would wonder about: one from outside the key, else the richest one. */
function surprisingChord(song: Song, chords: readonly ChordEvent[]): string | null {
  const parsed = chords.flatMap(({ symbol }) => {
    const chord = parseSymbol(symbol);
    return chord ? [{ symbol, ...chord }] : [];
  });
  const { key } = song;
  const outside =
    key &&
    parsed.find(({ root }) => {
      const step = (pitchClass(root) - pitchClass(key.tonic) + 12) % 12;
      return !SCALES[key.mode].includes(step);
    });
  const richest = [...parsed].sort(
    (a, b) => b.quality.length + (b.bass ? 2 : 0) - (a.quality.length + (a.bass ? 2 : 0)),
  )[0];
  const chosen = outside || (richest && (richest.quality || richest.bass) ? richest : null);
  return chosen ? shownSymbol(song, chosen.symbol) : null;
}
