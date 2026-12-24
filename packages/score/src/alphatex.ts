import type { ArrangementId, ChordEvent, PickingFinger, TabNote } from "@fretsight/schema";
import { playedSymbol } from "./chords.ts";
import {
  findArrangement,
  layoutBar,
  printedChords,
  type ScoreBeat,
  type ScoreSource,
} from "./layout.ts";
import { toFlatSyncPoints } from "./sync.ts";
import { type TechniqueMarks, techniqueMarks } from "./techniques.ts";
import { noteName } from "./tunings.ts";

const STEEL_GUITAR_PROGRAM = 25;
const RIGHT_HAND: Record<PickingFinger, number> = { p: 1, i: 2, m: 3, a: 4 };
/** Highest fret a diagram can show while still starting at the nut. */
const OPEN_DIAGRAM_FRETS = 4;

/** Makes any text safe inside a double-quoted alphaTex string. */
export const escapeTex = (text: string): string =>
  text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/["\\]/g, "\\$&");

const quote = (text: string): string => `"${escapeTex(text)}"`;
const props = (list: string[]): string => (list.length > 0 ? `{${list.join(" ")}}` : "");

/** alphaTex has no exponent notation. */
const number = (value: number, decimals: number): string =>
  value.toFixed(decimals).replace(/\.?0+$/, "");

function noteTex(note: TabNote, beat: ScoreBeat, isLast: boolean, marks: TechniqueMarks): string {
  const list: string[] = [];
  const start = marks.start.get(note);
  const end = marks.end.get(note);
  if (!beat.continued) {
    if (note.finger) list.push(`rf ${RIGHT_HAND[note.finger]}`);
    if (start) list.push(start);
  }
  if (note.letRing) list.push("lr");
  if (isLast && end) list.push(end);
  return `${beat.continued ? "-" : note.fret}.${note.string}${props(list)}`;
}

function beatTex(
  beat: ScoreBeat,
  next: ScoreBeat | undefined,
  capo: number,
  marks: TechniqueMarks,
): string {
  const list: string[] = [];
  if (beat.dotted) list.push("d");
  if (beat.chord) list.push(`ch ${quote(playedSymbol(beat.chord.symbol, capo))}`);

  const notes = beat.source?.notes ?? [];
  if (notes.length === 0) return `r.${beat.value}${props(list)}`;

  const strum = beat.continued ? null : beat.source?.strum;
  if (strum && notes.length > 1) list.push(strum === "down" ? "bd" : "bu");
  if (strum) list.push(strum === "down" ? "sd" : "su");

  const isLast = next?.source !== beat.source;
  const written = [...notes]
    .sort((a, b) => a.string - b.string)
    .map((note) => noteTex(note, beat, isLast, marks));
  const group = written.length === 1 ? written[0] : `(${written.join(" ")})`;
  return `${group}.${beat.value}${props(list)}`;
}

/** One diagram per name: alphaTab looks diagrams up by it. */
function chordDefinitions(song: ScoreSource): string[] {
  const shapes = new Map<string, NonNullable<ChordEvent["shape"]>>();
  for (const { symbol, shape } of song.chords) {
    const name = playedSymbol(symbol, song.capo);
    if (shape?.some((fret) => fret !== null) && !shapes.has(name)) shapes.set(name, shape);
  }
  return [...shapes].map(([name, shape]) => {
    const pressed = shape.filter((fret): fret is number => fret !== null && fret > 0);
    const firstFret = Math.max(...pressed, 0) > OPEN_DIAGRAM_FRETS ? Math.min(...pressed) : 1;
    const frets = shape.map((fret) => fret ?? "x").join(" ");
    return `\\chord (${quote(name)} ${frets}) {firstFret ${firstFret}}`;
  });
}

/** Meter and sections belong to the bar, not the track, so only the first track writes them. */
function barMeta(song: ScoreSource, index: number): string {
  const bar = song.bars[index];
  const previous = song.bars[index - 1];
  const list: string[] = [];
  if (bar && (bar.numerator !== previous?.numerator || bar.denominator !== previous.denominator))
    list.push(`\\ts (${bar.numerator} ${bar.denominator}) `);
  // alphaTab keeps one section per bar.
  const section = song.sections.findLast((s) => s.startBar === index);
  if (section) list.push(`\\section ${quote(section.name)} `);
  return list.join("");
}

function trackTex(
  song: ScoreSource,
  id: ArrangementId,
  isFirst: boolean,
  chords: Map<number, ChordEvent[]>,
): string {
  const arrangement = findArrangement(song, id);
  const marks = techniqueMarks(arrangement);
  const bars = song.bars.map((meter, index) => {
    const beats = layoutBar(meter, arrangement.bars[index]?.beats ?? [], chords.get(index) ?? []);
    const written = beats.map((beat, i) => beatTex(beat, beats[i + 1], song.capo, marks));
    return `${isFirst ? barMeta(song, index) : ""}${written.join(" ")}`;
  });
  return [
    `\\track ${quote(arrangement.name)}`,
    "\\staff {tabs}",
    `\\instrument ${STEEL_GUITAR_PROGRAM}`,
    `\\tuning (${song.tuning.strings.map((midi) => noteName(midi)).join(" ")}) {label ${quote(song.tuning.name)}}`,
    `\\capo ${song.capo}`,
    ...chordDefinitions(song),
    ...(isFirst ? syncTex(song) : []),
    bars.join(" |\n"),
  ].join("\n");
}

function syncTex(song: ScoreSource): string[] {
  const { bars, syncPoints, syncOffsetMs = 0 } = song;
  if (!syncPoints) return [];
  return toFlatSyncPoints({ bars, syncPoints, syncOffsetMs }).map(
    (p) =>
      `\\sync (${p.barIndex} ${p.barOccurence} ${number(p.millisecondOffset, 3)} ${number(p.barPosition, 6)})`,
  );
}

/**
 * Writes the song as alphaTex, one track per arrangement in the order given. Chord names are the
 * shapes the player fingers, so they agree with the diagrams and frets when there is a capo.
 */
export function toAlphaTex(
  song: ScoreSource,
  ids: ArrangementId[] = song.arrangements.map((a) => a.id),
): string {
  if (ids.length === 0) throw new RangeError("Choose at least one arrangement.");
  const chords = printedChords(song);
  return [
    `\\title ${quote(song.title)}`,
    ...(song.artist ? [`\\artist ${quote(song.artist)}`] : []),
    `\\tempo ${number(song.tempoBpm, 3)}`,
    ...ids.map((id, i) => trackTex(song, id, i === 0, chords)),
    "",
  ].join("\n");
}
