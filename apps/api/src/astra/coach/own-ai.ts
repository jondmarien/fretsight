import {
  type CoachRequest,
  type Edit,
  GRID_TICKS,
  type SongAnalysis,
  type TabBar,
  TechniqueSchema,
} from "@fretsight/schema";
import { chordTones } from "@fretsight/score";
import type { AstraRequest } from "../openai.ts";
import { coachRequest, type Room } from "./prompt.ts";
import type { BarRange } from "./song-text.ts";

/**
 * Fits a context of 8,192 tokens, instructions and answer included. Four new bars took a small model on
 * a processor over a minute. Measured in docs/research/2026-12-26-local-models.md.
 */
const ROOM: Room = { changedBars: 8, tabCharacters: 5000, thinkingTokens: 0 };
const MAX_HISTORY = 4;
const MAX_HISTORY_TEXT = 600;

/** What small models got wrong in our tests. */
const REMINDERS = `REMEMBER
Any question about guitar or music is on topic, in every language. So is a message that also asks for something else: answer the part about music.
Every beat begins with its start and length, such as "4+2". A rest is a gap: leave it out, and never write "rest".
A bar you send replaces all of that bar. Give it all of its beats, from 0 to its end, made from the notes and the chord of that same bar. Never use the notes of the example.
In [A@0], A is the chord and 0 is where it starts. "@0" is never part of a chord name.
chords is only for a player who wants another chord name. In all other answers it is empty, also when you change bars.
When the player only asks a question, bars is empty too.
Say that you changed something only when it is in bars or chords, and never write the notation into text.`;

const TIME = String.raw`[0-9]{1,2}(\.5)?`;
const NOTE = `[1-6]:[0-9]{1,2}[pima]?(/(${TechniqueSchema.options.join("|")}))?`;
const BEAT = String.raw`^${TIME}\+${TIME}( (down|up))?( ${NOTE}){1,6}$`;
const SYMBOL = String.raw`^(N\.C\.|[A-G][#b]?[A-Za-z0-9#+()/-]{0,12})$`;

/** The shape of the answer with the rules that a server can hold a model to while it writes. */
function schemaFor(song: SongAnalysis, { start, end }: BarRange): Record<string, unknown> {
  const bar = { type: "integer", minimum: start + 1, maximum: end };
  const chords = song.chords.filter((chord) => chord.bar >= start && chord.bar < end);
  const starts = [...new Set(chords.map(({ tick }) => tick / GRID_TICKS))].toSorted(
    (a, b) => a - b,
  );
  const list = (properties: Record<string, unknown>, maxItems: number) => ({
    type: "array",
    maxItems,
    items: {
      type: "object",
      additionalProperties: false,
      required: Object.keys(properties),
      properties,
    },
  });
  const properties = {
    onTopic: { type: "boolean" },
    text: { type: "string" },
    summary: { anyOf: [{ type: "string" }, { type: "null" }] },
    bars: list(
      { bar, beats: { type: "array", items: { type: "string", pattern: BEAT } } },
      Math.min(end - start, ROOM.changedBars),
    ),
    chords: list(
      {
        bar,
        start: starts.length > 0 ? { type: "number", enum: starts } : { type: "number" },
        symbol: { type: "string", pattern: SYMBOL },
      },
      chords.length,
    ),
  };
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
}

/** Like `coachRequest`, for models that are smaller, slower and less careful than those of OpenAI. */
export function ownAiRequest(
  song: SongAnalysis,
  question: Omit<CoachRequest, "revision">,
  draft: SongAnalysis | null = null,
): { request: AstraRequest; shown: BarRange } {
  const history = question.history
    .slice(-MAX_HISTORY)
    .map((turn) => ({ ...turn, text: turn.text.slice(0, MAX_HISTORY_TEXT).toWellFormed() }));
  const { request, shown } = coachRequest(song, { ...question, history }, draft, ROOM);
  const [instructions, ...rest] = request.messages;
  return {
    request: {
      ...request,
      messages: [
        { role: "developer", content: `${instructions?.content ?? ""}\n\n${REMINDERS}` },
        ...rest,
      ],
      format: { name: "coaching", schema: schemaFor(song, shown) },
    },
    shown,
  };
}

/**
 * Bars whose notes come from another chord than the one above them, which nobody asked for by asking for
 * something easier. A small model copies the example of the instructions into them, and every other check
 * is about whether a bar can be played, not about how it sounds.
 */
export function strayBars(edits: Edit[], song: SongAnalysis, arrangement: string): string[] {
  const names = new Map(
    edits.flatMap((edit) =>
      edit.type === "setChord" ? [[edit.chordId, edit.symbol] as const] : [],
    ),
  );
  const current = song.arrangements.find(({ id }) => id === arrangement)?.bars ?? [];
  const bars = edits.flatMap((edit) => (edit.type === "replaceBars" ? edit.bars : []));
  return bars.flatMap((bar) => {
    const chords = song.chords.filter((chord) => chord.bar === bar.index);
    const renamed = chords.map((chord) => ({
      ...chord,
      symbol: names.get(chord.id) ?? chord.symbol,
    }));
    const old = current[bar.index];
    if (belongs(bar, renamed) || !old || !belongs(old, chords)) return [];
    const symbols = renamed.map(({ symbol }) => symbol).join(", ");
    return [
      `Bar ${bar.index + 1}: most of these notes do not belong to its chord, ${symbols}. Use notes that the bar has now.`,
    ];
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
