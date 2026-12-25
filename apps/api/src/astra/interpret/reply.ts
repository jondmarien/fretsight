import {
  ChordSymbolSchema,
  type Interpretation,
  type InterpretRequest,
  InterpretationSchema,
  MAX_CAPO,
} from "@fretsight/schema";
import { chordTones, NO_CHORD, TUNING_PRESETS } from "@fretsight/score";
import { z } from "zod";
import { cleanLine } from "../model-text.ts";
import type { PlacedNote } from "./evidence.ts";
import { longestBar, type Passage } from "./passages.ts";
import { MAX_TIPS, STYLES } from "./prompt.ts";

/** Our note model is right far more often than this. An answer that says otherwise is nonsense. */
const MAX_FALSE_SHARE = 0.45;
const MAX_TIP_LENGTH = 240;
const MAX_REASON_LENGTH = 160;
const MAX_NAME_LENGTH = 60;

const ReplySchema = z.strictObject({
  chords: z.array(z.string()).min(1),
  falseNotes: z.array(z.int()),
  sections: z.array(z.string()),
  tuning: z
    .strictObject({
      id: z.enum(TUNING_PRESETS.map((tuning) => tuning.id)),
      capo: z.int().min(0).max(MAX_CAPO),
      reason: z.string().trim().min(1),
    })
    .nullable(),
  style: z.enum(STYLES).nullable(),
  tips: z.array(z.string()),
});

/** Says what is wrong in general terms. Never quotes the reply, because this goes into the log. */
export class ReplyError extends Error {
  override readonly name = "ReplyError";
}

export interface PassageReading {
  chords: Interpretation["chords"];
  /** Indexes into the notes of the request. */
  falseNotes: number[];
  sections: Interpretation["sections"];
  tuningHint: Interpretation["tuningHint"];
  style: Interpretation["style"];
  tips: string[];
  /** How many notes it is based on. */
  weight: number;
}

interface AtBeat {
  startBeat: number;
  text: string;
}

/** Reads entries like `"12 Am7"`. Every beat must exist, and each must come after the one before. */
function readBeats(entries: string[], beatCount: number, what: string): AtBeat[] {
  let previous = -1;
  return entries.map((entry) => {
    const match = /^(\d{1,5}) (.+)$/.exec(entry.trim());
    if (!match?.[1] || !match[2]) throw new ReplyError(`${what}: an entry has no beat`);
    const startBeat = Number(match[1]);
    if (startBeat >= beatCount) throw new ReplyError(`${what}: a beat does not exist`);
    if (startBeat <= previous) throw new ReplyError(`${what}: beats do not rise`);
    previous = startBeat;
    return { startBeat, text: match[2].trim() };
  });
}

function readSymbol(text: string): string {
  const symbol = text.replaceAll("♯", "#").replaceAll("♭", "b");
  const known = symbol === NO_CHORD || chordTones(symbol) !== null;
  if (!known || !ChordSymbolSchema.safeParse(symbol).success)
    throw new ReplyError("chords: a symbol does not parse");
  return symbol;
}

/**
 * What was said about the bars around the passage belongs to the neighbours. Only the chord that is
 * already sounding when the passage begins is kept.
 */
function chordsWithin(chords: AtBeat[], { start, end }: Passage): Interpretation["chords"] {
  const sounding = chords.findLast((chord) => chord.startBeat <= start);
  const inside = chords.filter((chord) => chord.startBeat > start && chord.startBeat < end);
  return [...(sounding ? [{ ...sounding, startBeat: start }] : []), ...inside].map(
    ({ startBeat, text }) => ({ startBeat, symbol: readSymbol(text) }),
  );
}

const shorten = (text: string, length: number): string =>
  text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`.toWellFormed();

/** Text for the player, or nothing when it is unfit to be shown. */
function shown(text: string, length: number): string[] {
  const line = cleanLine(text);
  return line === null ? [] : [shorten(line, length)];
}

const BEATS = /\bbeats?\s+(\d+(?:(?:\s*[,\u2013-]\s*|\s*,?\s+(?:and|or|to|through|&)\s+)\d+)*)/gi;

/**
 * Beats counted through the whole song mean nothing to a player. "On beats 2 and 4" does. We count from
 * 0 and players from 1, so a 0 is always ours.
 */
const namesSongBeat = (tip: string, beatsInBar: number): boolean =>
  [...tip.matchAll(BEATS)].some(([, numbers = ""]) =>
    numbers.split(/\D+/).some((number) => Number(number) === 0 || Number(number) > beatsInBar),
  );

/** Checks one reply against the passage it is about. Throws `ReplyError` if anything is off. */
export function readPassage(
  text: string,
  placed: PlacedNote[],
  passage: Passage,
  { beatsMs, downbeats }: Pick<InterpretRequest, "beatsMs" | "downbeats">,
): PassageReading {
  const beatCount = beatsMs.length;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ReplyError("not JSON");
  }
  const parsed = ReplySchema.safeParse(json);
  if (!parsed.success) {
    const { path = [] } = parsed.error.issues[0] ?? {};
    throw new ReplyError(`${String(path[0] ?? "reply")}: wrong shape`);
  }
  const reply = parsed.data;

  const chords = chordsWithin(readBeats(reply.chords, beatCount, "chords"), passage);
  if (chords.length === 0) throw new ReplyError("chords: none in this passage");
  const sections = readBeats(reply.sections, beatCount, "sections")
    .filter(({ startBeat }) => startBeat >= passage.start && startBeat < passage.end)
    .flatMap(({ startBeat, text: name }) =>
      shown(name, MAX_NAME_LENGTH).map((fit) => ({ startBeat, name: fit })),
    );

  const own = placed.filter((item) => item.beat >= passage.start && item.beat < passage.end);
  const byId = new Map(own.flatMap((item) => (item.doubt ? [[item.doubt.id, item.index]] : [])));
  const falseNotes = [...new Set(reply.falseNotes)].map((id) => {
    const index = byId.get(id);
    if (index === undefined) throw new ReplyError("falseNotes: an id does not exist");
    return index;
  });
  if (falseNotes.length > own.length * MAX_FALSE_SHARE)
    throw new ReplyError("falseNotes: too many notes");

  const { tuning } = reply;
  const [reason] = shown(tuning?.reason ?? "", MAX_REASON_LENGTH);
  return {
    chords,
    falseNotes,
    sections,
    tuningHint:
      tuning && reason !== undefined ? { tuningId: tuning.id, capo: tuning.capo, reason } : null,
    style: reply.style,
    tips: reply.tips.flatMap((tip) =>
      namesSongBeat(tip, longestBar(downbeats)) ? [] : shown(tip, MAX_TIP_LENGTH),
    ),
    weight: own.length,
  };
}

/** The value whose passages have the most notes together. */
function heaviest<T>(
  readings: PassageReading[],
  pick: (reading: PassageReading) => T | null,
  keyOf: (value: T) => string,
): T | null {
  const totals = new Map<string, { value: T; weight: number }>();
  for (const reading of readings) {
    const value = pick(reading);
    if (value === null) continue;
    const entry = totals.get(keyOf(value)) ?? { value, weight: 0 };
    entry.weight += reading.weight;
    totals.set(keyOf(value), entry);
  }
  return [...totals.values()].toSorted((a, b) => b.weight - a.weight)[0]?.value ?? null;
}

/** Puts the passages, given in order, back together into one song. */
export function mergeReadings(readings: PassageReading[]): {
  interpretation: Interpretation;
  tips: string[];
} {
  const chords = readings
    .flatMap((reading) => reading.chords)
    .filter((chord, i, all) => chord.symbol !== all[i - 1]?.symbol);
  const sections = readings.reduce<Interpretation["sections"]>((merged, reading) => {
    // A section that runs across the cut is sometimes named again right after it.
    const [first, ...rest] = reading.sections;
    const atCut = first?.startBeat === reading.chords[0]?.startBeat;
    const repeated = atCut && first !== undefined && first.name === merged.at(-1)?.name;
    return [...merged, ...(repeated ? rest : reading.sections)];
  }, []);
  const merged = InterpretationSchema.safeParse({
    chords,
    falseNotes: readings.flatMap((reading) => reading.falseNotes).toSorted((a, b) => a - b),
    sections,
    tuningHint: heaviest(
      readings,
      (reading) => reading.tuningHint,
      (hint) => `${hint.tuningId} ${hint.capo}`,
    ),
    style: heaviest(readings, (reading) => reading.style, String),
  });
  if (!merged.success) throw new ReplyError("the passages do not fit together");
  const tips = [...new Set(readings.flatMap((reading) => reading.tips))].slice(0, MAX_TIPS);
  return { interpretation: merged.data, tips };
}
