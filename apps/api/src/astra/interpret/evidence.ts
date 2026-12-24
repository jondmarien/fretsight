import type { InterpretRequest } from "@fretsight/schema";
import { noteName } from "@fretsight/score";

// Turns what our models measured into short text, one line per beat. Measured on ten recordings with
// known notes: the marks below cover 94 % of the notes Astra called false when it saw all of them.

const DOUBTFUL_CONFIDENCE = 0.55;
const REPEAT_CONFIDENCE = 0.65;
/** Semitones from a string's pitch to its octaves and overtones. */
const OVERTONES = [12, 19, 24, 28, 31, 34, 36];
/** Notes of one strum start a little apart. */
const TOGETHER_MS = 60;
/** Two detections closer than this are one string sounding on. */
const TOUCHING_MS = 30;
const LONGEST_NOTE_MS = 20_000;
const PARTS_PER_BEAT = 4;

type Note = InterpretRequest["notes"][number];
type Mark = "o" | "r" | "";

export interface PlacedNote {
  note: Note;
  /** Position in the request, which is what the worker knows a note by. */
  index: number;
  beat: number;
  /** Quarters of a beat after `beat`. Negative before the first beat. */
  part: number;
  /** Set on notes that may be ghosts. Only these get an id, so only these can be called false. */
  doubt: { id: number; mark: Mark } | null;
}

/** Index of the last entry that is not after `ms`, or 0. */
function lastBefore(beatsMs: number[], ms: number): number {
  let low = 0;
  let high = beatsMs.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((beatsMs[middle] ?? 0) <= ms) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function placeInBeats(beatsMs: number[], ms: number): { beat: number; part: number } {
  const beat = lastBefore(beatsMs, ms);
  const start = beatsMs[beat] ?? 0;
  const next = beatsMs[beat + 1];
  const length = next === undefined ? start - (beatsMs[beat - 1] ?? 0) : next - start;
  const part = Math.round(((ms - start) / length) * PARTS_PER_BEAT);
  return next !== undefined && part >= PARTS_PER_BEAT
    ? { beat: beat + 1, part: 0 }
    : { beat, part };
}

/** Notes by pitch, each list in order of time. */
type Pitches = Map<number, Note[]>;

/**
 * Whether a note of this pitch that starts at `latest` or before, and not long ago, passes the test.
 * It looks at that one pitch only, because comparing all notes with each other takes seconds in a
 * dense song, and nobody else gets an answer meanwhile.
 */
function hasNote(
  pitches: Pitches,
  midi: number,
  latest: number,
  test: (other: Note) => boolean,
): boolean {
  const notes = pitches.get(midi) ?? [];
  let low = 0;
  let high = notes.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((notes[middle]?.startMs ?? 0) <= latest) low = middle + 1;
    else high = middle;
  }
  for (let i = low - 1; i >= 0; i--) {
    const other = notes[i];
    if (!other || other.startMs < latest - LONGEST_NOTE_MS) return false;
    if (test(other)) return true;
  }
  return false;
}

/** Why a note may be a ghost, or null when there is no reason to doubt it. */
function markOf(note: Note, pitches: Pitches): Mark | null {
  const { startMs, midi, confidence } = note;
  const isOvertone = OVERTONES.some((interval) =>
    hasNote(
      pitches,
      midi - interval,
      startMs + TOGETHER_MS,
      (other) => other.confidence >= confidence && other.endMs > startMs,
    ),
  );
  if (isOvertone) return "o";
  const isRepeat =
    confidence < REPEAT_CONFIDENCE &&
    hasNote(
      pitches,
      midi,
      startMs,
      (other) =>
        other.confidence >= confidence &&
        other.startMs < startMs &&
        other.endMs >= startMs - TOUCHING_MS,
    );
  if (isRepeat) return "r";
  return confidence < DOUBTFUL_CONFIDENCE ? "" : null;
}

/** All notes in order of time, with ids that count through the whole song. */
export function placeNotes({ notes, beatsMs }: InterpretRequest): PlacedNote[] {
  const sorted = notes
    .map((note, index) => ({ note, index }))
    .toSorted((a, b) => a.note.startMs - b.note.startMs || a.note.midi - b.note.midi);
  const pitches: Pitches = Map.groupBy(
    sorted.map(({ note }) => note),
    (note) => note.midi,
  );
  let nextId = 0;
  return sorted.map(({ note, index }) => {
    const mark = markOf(note, pitches);
    const doubt = mark === null ? null : { id: nextId++, mark };
    return { note, index, doubt, ...placeInBeats(beatsMs, note.startMs) };
  });
}

const percent = (confidence: number): string => String(Math.round(confidence * 100));

const noteText = ({ note, doubt }: PlacedNote): string =>
  noteName(note.midi) +
  (doubt ? `?${doubt.id}${doubt.mark || ":"}${percent(note.confidence)}` : "");

/**
 * One line per beat from `from` up to `to`. A bar's first beat has a star. `=` is a guessed chord,
 * `+2` moves on to two quarters of the beat.
 */
export function beatLines(
  request: InterpretRequest,
  placed: PlacedNote[],
  [from, to]: [number, number],
  { withDoubtful }: { withDoubtful: boolean },
): string[] {
  const barStarts = new Set(request.downbeats);
  const inRange = placed.filter((item) => item.beat >= from && item.beat < to);
  const notes = Map.groupBy(
    withDoubtful ? inRange : inRange.filter((item) => !item.doubt),
    (item) => item.beat,
  );
  const chords = Map.groupBy(
    request.chords,
    (chord) => placeInBeats(request.beatsMs, chord.startMs).beat,
  );
  const lines: string[] = [];
  for (let beat = from; beat < to; beat++) {
    const words = (chords.get(beat) ?? []).map(
      (chord) => `=${chord.symbol} ${percent(chord.confidence)}`,
    );
    let part = 0;
    for (const item of notes.get(beat) ?? []) {
      if (item.part !== part) words.push(item.part > 0 ? `+${item.part}` : String(item.part));
      part = item.part;
      words.push(noteText(item));
    }
    if (words.length > 0 || barStarts.has(beat))
      lines.push([`${beat}${barStarts.has(beat) ? "*" : ""}`, ...words].join(" "));
  }
  return lines;
}
