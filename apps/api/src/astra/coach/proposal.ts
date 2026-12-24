import {
  type ArrangementId,
  ChordSymbolSchema,
  type Edit,
  EditSchema,
  GRID_TICKS,
  MAX_FRET,
  type SongAnalysis,
  type TabBar,
} from "@fretsight/schema";
import { chordTones, findUnplayable, NO_CHORD } from "@fretsight/score";
import { z } from "zod";
import type { ApplyEdits } from "../../songs/service.ts";
import { findBlockedStrings } from "./hand.ts";
import { barLength, barText, type DraftBeat, parseBeat } from "./notation.ts";
import type { BarRange } from "./song-text.ts";

const MAX_EDITS = 100;
const MAX_BARS_PER_EDIT = 64;
const MAX_PROBLEMS = 12;

const ReplySchema = z.strictObject({
  text: z.string().trim().min(1),
  summary: z.string().nullable(),
  bars: z.array(z.strictObject({ bar: z.int(), beats: z.array(z.string()) })),
  chords: z.array(z.strictObject({ bar: z.int(), start: z.number(), symbol: z.string() })),
});
export type CoachAnswer = z.infer<typeof ReplySchema>;

/** Null when it is not the JSON we asked for. */
export function readCoachReply(text: string): CoachAnswer | null {
  try {
    return ReplySchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

export interface ProposalScope {
  song: SongAnalysis;
  arrangement: ArrangementId;
  /** Bars that may change. */
  allowed: BarRange;
  applyEdits: ApplyEdits;
  /** Makes the ids of this proposal unlike any other. */
  idPrefix: string;
}

/**
 * Turns Astra's bars and chord names into edits, with ids and pitches from us. `edits` is empty when
 * nothing would change. `problems` says, for Astra, why the proposal cannot be used.
 */
export function buildProposal(
  answer: CoachAnswer,
  scope: ProposalScope,
): { edits: Edit[]; problems: string[] } {
  const problems: string[] = [];
  const bars = newBars(answer.bars, scope, problems);
  const edits = [
    ...barEdits(bars, scope.arrangement),
    ...chordEdits(answer.chords, scope, problems),
  ];
  const unplayable = findUnplayable(bars);
  problems.push(...new Set(unplayable.length > 0 ? unplayable : findBlockedStrings(bars)));
  if (edits.length > MAX_EDITS) problems.push("There are too many changes at once.");
  if (problems.length === 0 && edits.length > 0) problems.push(...applyProblems(edits, scope));
  return { edits, problems: problems.slice(0, MAX_PROBLEMS) };
}

const isAllowed = (bar: number, { start, end }: BarRange): boolean => bar >= start && bar < end;

function newBars(
  drafts: CoachAnswer["bars"],
  { song, arrangement, allowed, idPrefix }: ProposalScope,
  problems: string[],
): TabBar[] {
  const current = song.arrangements.find((item) => item.id === arrangement)?.bars ?? [];
  const notes = current.flatMap((bar) => bar.beats.flatMap((beat) => beat.notes));
  const letRing = notes.filter((note) => note.letRing).length * 2 > notes.length;
  const seen = new Set<number>();

  const bars = drafts.flatMap(({ bar: number, beats: texts }): TabBar[] => {
    const index = number - 1;
    const bar = song.bars[index];
    const at = `Bar ${number}`;
    if (!bar || !isAllowed(index, allowed)) {
      problems.push(`${at} may not be changed.`);
      return [];
    }
    if (seen.has(index)) {
      problems.push(`${at} is there twice.`);
      return [];
    }
    seen.add(index);
    const beats = readBeats(texts, barLength(bar) * GRID_TICKS, at, problems);
    // Frets count from the capo, and the neck does not get longer.
    const lastFret = MAX_FRET - song.capo;
    if (beats.some((beat) => beat.notes.some((note) => note.fret > lastFret)))
      problems.push(`${at}: with the capo, the last fret is ${lastFret}.`);
    return [
      {
        index,
        beats: beats.map((beat, b) => ({
          id: `${idPrefix}-${index}-${b}`,
          tick: beat.tick,
          durationTicks: beat.durationTicks,
          strum: beat.strum,
          notes: beat.notes.map((note, n) => ({
            ...note,
            id: `${idPrefix}-${index}-${b}-${n}`,
            midi: (song.tuning.strings[note.string - 1] ?? 0) + song.capo + note.fret,
            confidence: 1,
            letRing: letRing && note.technique !== "mute",
            edited: true,
          })),
        })),
      },
    ];
  });
  return bars
    .filter((bar) => {
      const old = current[bar.index];
      return !old || barText(old) !== barText(bar);
    })
    .toSorted((a, b) => a.index - b.index);
}

function readBeats(texts: string[], barTicks: number, at: string, problems: string[]): DraftBeat[] {
  let end = 0;
  return texts.flatMap((text) => {
    const beat = parseBeat(text);
    if (typeof beat === "string") {
      problems.push(`${at}: ${beat}.`);
      return [];
    }
    if (beat.tick < end) problems.push(`${at} has beats that overlap or are out of order.`);
    end = Math.max(end, beat.tick + beat.durationTicks);
    if (end > barTicks)
      problems.push(`${at} is longer than its ${barTicks / GRID_TICKS} sixteenths.`);
    // A rest is a gap, and an empty beat would only be in the way when the player adds notes.
    return beat.notes.length > 0 ? [beat] : [];
  });
}

/** One edit for each run of neighbouring bars. */
function barEdits(bars: TabBar[], arrangement: ArrangementId): Edit[] {
  const runs: TabBar[][] = [];
  for (const bar of bars) {
    const run = runs.at(-1);
    if (run && run.at(-1)?.index === bar.index - 1 && run.length < MAX_BARS_PER_EDIT) run.push(bar);
    else runs.push([bar]);
  }
  return runs.map((run) => ({
    type: "replaceBars",
    arrangement,
    startBar: run[0]?.index ?? 0,
    bars: run,
  }));
}

function chordEdits(
  drafts: CoachAnswer["chords"],
  { song, allowed }: ProposalScope,
  problems: string[],
): Edit[] {
  const seen = new Set<string>();
  return drafts.flatMap(({ bar: number, start, symbol }): Edit[] => {
    const at = `Bar ${number}`;
    const refuse = (problem: string): Edit[] => {
      problems.push(problem);
      return [];
    };
    if (!isAllowed(number - 1, allowed)) return refuse(`${at} may not be changed.`);
    const chord = song.chords.find(
      (item) => item.bar === number - 1 && item.tick === Math.round(start * GRID_TICKS),
    );
    if (!chord) return refuse(`${at} has no chord that starts at ${start}.`);
    if (seen.has(chord.id)) return refuse(`${at} has two names for the chord at ${start}.`);
    seen.add(chord.id);
    const isName =
      ChordSymbolSchema.safeParse(symbol).success &&
      (symbol === NO_CHORD || chordTones(symbol) !== null);
    if (!isName)
      return refuse(`${at}: ${JSON.stringify(symbol.slice(0, 24))} is not a chord name.`);
    return chord.symbol === symbol ? [] : [{ type: "setChord", chordId: chord.id, symbol }];
  });
}

/** The same checks as when the player accepts, so an accepted proposal cannot fail. */
function applyProblems(edits: Edit[], { song, applyEdits }: ProposalScope): string[] {
  if (!z.array(EditSchema).safeParse(edits).success) return ["The change is not valid."];
  try {
    applyEdits(song, edits);
    return [];
  } catch (error) {
    if (error instanceof Error && error.name === "EditError") return [error.message];
    throw error;
  }
}
