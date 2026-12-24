import { importer, model, Settings } from "@coderline/alphatab";
import { type SongAnalysis, SongAnalysisSchema } from "@fretsight/schema";
import demo from "../../../fixtures/demo-song.json";

export const loadDemo = (): SongAnalysis => SongAnalysisSchema.parse(structuredClone(demo));

/** Parses with alphaTab and fails on any diagnostic, hints and warnings included. */
export function parseTex(tex: string): model.Score {
  const reader = new importer.AlphaTexImporter();
  reader.logErrors = false;
  reader.initFromString(tex, new Settings());
  const diagnostics = (): string[] =>
    [reader.lexerDiagnostics, reader.parserDiagnostics, reader.semanticDiagnostics].flatMap((bag) =>
      bag.items.map((d) => `${d.message} at line ${d.start?.line}`),
    );
  let score: model.Score;
  try {
    score = reader.readScore();
  } catch (error) {
    throw new Error(`alphaTab rejected the score: ${diagnostics().join("; ")}\n${tex}`, {
      cause: error,
    });
  }
  if (diagnostics().length > 0) throw new Error(diagnostics().join("; "));
  return score;
}

/** One sounding note, in our terms, with tied parts joined. */
export interface HeardNote {
  bar: number;
  tick: number;
  durationTicks: number;
  string: number;
  fret: number;
  midi: number;
}

const inOrder = (a: HeardNote, b: HeardNote): number =>
  a.bar - b.bar || a.tick - b.tick || a.string - b.string;

/**
 * Our pitch is always the fretted one. alphaTab's `realValue` adds the harmonic, and counts a
 * natural harmonic from the open string instead of from the fret.
 */
const pressedPitch = (note: model.Note): number =>
  note.realValue -
  note.harmonicPitch +
  (note.harmonicType === model.HarmonicType.Natural ? note.fret : 0);

/** What alphaTab would play for a track, read back from its model. */
export function heardNotes(track: model.Track): HeardNote[] {
  const notes: HeardNote[] = [];
  for (const bar of track.staves[0]!.bars) {
    const ringing = new Map<number, HeardNote>();
    for (const beat of bar.voices[0]!.beats) {
      for (const note of beat.notes) {
        const string = 7 - note.string;
        const held = ringing.get(string);
        if (note.isTieDestination) {
          if (!held || held.tick + held.durationTicks !== beat.playbackStart)
            throw new Error(`Loose tie in bar ${bar.index} at ${beat.playbackStart}`);
          held.durationTicks += beat.playbackDuration;
          continue;
        }
        const heard = {
          bar: bar.index,
          tick: beat.playbackStart,
          durationTicks: beat.playbackDuration,
          string,
          fret: note.fret,
          midi: pressedPitch(note),
        };
        notes.push(heard);
        ringing.set(string, heard);
      }
    }
  }
  return notes.sort(inOrder);
}

export function writtenNotes(song: SongAnalysis, arrangement: number): HeardNote[] {
  return song.arrangements[arrangement]!.bars.flatMap((bar) =>
    bar.beats.flatMap((beat) =>
      beat.notes.map(({ string, fret, midi }) => ({
        bar: bar.index,
        tick: beat.tick,
        durationTicks: beat.durationTicks,
        string,
        fret,
        midi,
      })),
    ),
  ).sort(inOrder);
}
