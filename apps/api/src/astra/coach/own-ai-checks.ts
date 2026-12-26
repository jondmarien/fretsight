import type { ArrangementId, Edit, SongAnalysis, TabBar } from "@fretsight/schema";
import { chordTones } from "@fretsight/score";
import { barText } from "./notation.ts";
import type { CoachAnswer } from "./proposal.ts";

// All other checks are about whether a bar can be played, not about how it sounds. Models of OpenAI passed
// our tests without these. Smaller ones often do something else than what they say.

/** What the bars of an answer would become, and what they are now. */
export interface Change {
  edits: Edit[];
  song: SongAnalysis;
  arrangement: ArrangementId;
}

/** Every note of the example in the instructions, as string:fret. */
const EXAMPLE = new Set(["6:3", "4:0", "3:0", "2:0", "1:3"]);

/** For the model: bars with the notes of our own example, which belong to another chord. */
export function copiedExamples(change: Change): string[] {
  return outsideChords(change)
    .filter(({ bar }) => {
      const notes = bar.beats.flatMap((beat) => beat.notes);
      return (
        notes.some(({ fret }) => fret > 0) &&
        notes.every(({ string, fret }) => EXAMPLE.has(`${string}:${fret}`))
      );
    })
    .map(
      ({ bar, symbols }) =>
        `Bar ${bar.index + 1}: these are the notes of the example in your instructions, and they do not belong to its chord, ${symbols}. Make this bar from the notes it has now. If the player asked for another chord, put its name into chords too.`,
    );
}

/**
 * For the player: what the answer does not say about itself. Never a reason to refuse it, because all of
 * this can be just what the player asked for.
 */
export function remarks(answer: CoachAnswer, change: Change, draft: SongAnalysis | null): string[] {
  const { edits, song, arrangement } = change;
  if (edits.length === 0)
    return answer.bars.length + answer.chords.length > 0 ? ["Nothing in the tab was changed."] : [];
  if (draft && isIn(draft, change)) return ["This is the same as the last proposal."];
  if (answer.bars.length > 0 && edits.every(({ type }) => type === "setChord"))
    return ["Only the chord name would change. The notes stay as they are."];

  const current = barsOf(song, arrangement);
  const filled = newBars(edits).filter(
    (bar) =>
      hasNotes(bar) &&
      !hasNotes(current[bar.index]) &&
      !song.chords.some((chord) => chord.bar === bar.index),
  );
  const outside = outsideChords(change);
  const [only] = outside;
  return [
    ...(filled.length > 0
      ? [
          `${listed(filled, "Bar", "Bars")} ${filled.length === 1 ? "was a rest" : "were rests"} and would get notes.`,
        ]
      : []),
    ...(only
      ? [
          `Most notes in ${listed(
            outside.map(({ bar }) => bar),
            "bar",
            "bars",
          )} are outside ${outside.length === 1 ? `its chord, ${only.symbols}` : "their chords"}. Look closely before you keep this.`,
        ]
      : []),
  ];
}

/** New bars whose notes are mostly from another chord than the one above them, which the old ones were not. */
function outsideChords({ edits, song, arrangement }: Change): { bar: TabBar; symbols: string }[] {
  const names = new Map(
    edits.flatMap((edit) =>
      edit.type === "setChord" ? [[edit.chordId, edit.symbol] as const] : [],
    ),
  );
  const current = barsOf(song, arrangement);
  return newBars(edits).flatMap((bar) => {
    const chords = song.chords.filter((chord) => chord.bar === bar.index);
    const renamed = chords.map((chord) => ({
      ...chord,
      symbol: names.get(chord.id) ?? chord.symbol,
    }));
    const old = current[bar.index];
    if (belongs(bar, renamed) || !old || !belongs(old, chords)) return [];
    return [{ bar, symbols: renamed.map(({ symbol }) => symbol).join(", ") }];
  });
}

/** Whether at least half of the notes are in the chord that sounds with them, as far as we know it. */
function belongs(bar: TabBar, chords: SongAnalysis["chords"]): boolean {
  const known = bar.beats.flatMap(({ tick, notes }) => {
    const chord = chords.findLast((item) => item.tick <= tick);
    const tones = chord && chordTones(chord.symbol);
    return tones ? notes.map(({ midi }) => tones.allowed.has(midi % 12)) : [];
  });
  return known.filter(Boolean).length * 2 >= known.length;
}

/** Whether a song already has all of a change. */
function isIn(song: SongAnalysis, { edits, arrangement }: Change): boolean {
  const bars = barsOf(song, arrangement);
  const hasBars = newBars(edits).every((bar) => {
    const there = bars[bar.index];
    return there !== undefined && barText(there) === barText(bar);
  });
  return (
    hasBars &&
    edits.every(
      (edit) =>
        edit.type !== "setChord" ||
        song.chords.some(({ id, symbol }) => id === edit.chordId && symbol === edit.symbol),
    )
  );
}

const barsOf = (song: SongAnalysis, arrangement: ArrangementId): TabBar[] =>
  song.arrangements.find(({ id }) => id === arrangement)?.bars ?? [];

const newBars = (edits: Edit[]): TabBar[] =>
  edits.flatMap((edit) => (edit.type === "replaceBars" ? edit.bars : []));

const hasNotes = (bar: TabBar | undefined): boolean =>
  bar?.beats.some(({ notes }) => notes.length > 0) ?? false;

const list = new Intl.ListFormat("en-GB");

const listed = (bars: TabBar[], one: string, many: string): string =>
  `${bars.length === 1 ? one : many} ${list.format(bars.map(({ index }) => String(index + 1)))}`;
