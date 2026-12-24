import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { type InterpretRequest, InterpretRequestSchema } from "@fretsight/schema";
import { noteName } from "@fretsight/score";
import { z } from "zod";

/** The files in `docs/research/astra-experiment/evidence`: times in ms, rows as arrays. */
const RecordingSchema = z.object({
  dur: z.number(),
  notes: z.array(z.tuple([z.number(), z.number(), z.int(), z.number()])),
  chords: z.array(z.tuple([z.number(), z.number(), z.string(), z.number()])),
  beats: z.array(z.number()),
  down: z.array(z.number()),
});
type Recording = z.infer<typeof RecordingSchema>;

export interface EvidenceFile {
  name: string;
  recording: Recording;
  request: InterpretRequest;
}

/** Every `.json` file in the given files and folders. */
export async function listEvidence(paths: string[]): Promise<string[]> {
  const lists = await Promise.all(
    paths.map(async (path) =>
      (await stat(path)).isDirectory()
        ? (await readdir(path)).toSorted().map((name) => join(path, name))
        : [path],
    ),
  );
  return lists.flat().filter((file) => file.endsWith(".json"));
}

export async function readEvidence(file: string): Promise<EvidenceFile> {
  const recording = RecordingSchema.parse(await Bun.file(file).json());
  const request = InterpretRequestSchema.parse({
    durationMs: recording.dur,
    beatsMs: recording.beats,
    downbeats: recording.beats.flatMap((ms, i) => (recording.down.includes(ms) ? [i] : [])),
    chords: recording.chords.map(([startMs, endMs, symbol, confidence]) => ({
      startMs,
      endMs,
      symbol,
      confidence,
    })),
    notes: recording.notes.map(([startMs, endMs, midi, confidence]) => ({
      startMs,
      endMs,
      midi,
      confidence,
    })),
  });
  return { name: basename(file, ".json"), recording, request };
}

const seconds = (ms: number): string => (ms / 1000).toFixed(2);

/**
 * The evidence as the experiment of 2026-12-24 sent it, one line per note, to compare sizes with. The
 * instructions around it are not included.
 */
export function verboseEvidence({ notes, chords, beats, down }: Recording): string {
  return [
    beats.map((ms, i) => `${i}:${seconds(ms)}${down.includes(ms) ? "*" : ""}`).join(" "),
    ...chords.map(
      ([start, end, symbol, confidence]) =>
        `${seconds(start)}-${seconds(end)} ${symbol} ${confidence.toFixed(2)}`,
    ),
    ...notes.map(
      ([start, end, midi, confidence], i) =>
        `${i} ${seconds(start)} ${seconds(end - start)} ${noteName(midi)} ${confidence.toFixed(2)}`,
    ),
  ].join("\n");
}
