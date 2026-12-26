import { z } from "zod";
import { ErrorCodeSchema, JobKindSchema, JobStageSchema } from "./api.ts";
import { RearrangeRequestSchema } from "./edits.ts";
import { CapoSchema, ChordSymbolSchema, SongAnalysisShape } from "./song.ts";

/**
 * Worker protocol, version 1. All routes are under `/worker/v1` and need
 * `Authorization: Bearer <WORKER_TOKEN>`. Job routes also need `X-Lease-Token`.
 *
 *   POST /lease                          LeaseRequest -> 200 Lease | 204 nothing to do (long poll up to 20 s)
 *   POST /jobs/{id}/progress             Progress -> 204 (also renews the lease)
 *   GET  /jobs/{id}/source               the uploaded file, when source.type is "file"
 *   PUT  /jobs/{id}/tracks/{TrackKind}   raw audio/mp4 body -> 204
 *   POST /jobs/{id}/interpret            InterpretRequest -> 200 Interpretation | 204 Astra not available or failed
 *   POST /jobs/{id}/complete             Complete -> 204
 *   POST /jobs/{id}/fail                 Fail -> 204
 *
 * If the lease says `wantsRecording`, `interpret` also takes multipart/form-data with two parts:
 * `evidence`, the InterpretRequest as JSON, and `recording`, the original sound as bare signed 16-bit
 * little-endian samples, mono at 16 kHz, at most 20 minutes.
 *
 * 409 means the lease is gone: stop working on the job.
 */
export const LeaseRequestSchema = z
  .strictObject({ worker: z.string().min(1).max(80), kinds: z.array(JobKindSchema).min(1) })
  .meta({ id: "LeaseRequest" });

export const LeaseSchema = z
  .strictObject({
    jobId: z.string(),
    leaseToken: z.string(),
    leaseSeconds: z.int(),
    kind: JobKindSchema,
    attempt: z.int().min(1),
    title: z.string(),
    artist: z.string().nullable(),
    maxDurationMs: z.int(),
    /**
     * `interpret` can use the recording too. Only sent to a worker that asks for work with
     * `X-Worker-Features: recording`, because older ones refuse a lease with a field they do not know.
     */
    wantsRecording: z.boolean().optional(),
    /** Null for `rearrange`. */
    source: z
      .discriminatedUnion("type", [
        z.strictObject({ type: z.literal("file") }),
        z.strictObject({
          type: z.literal("youtube"),
          videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
        }),
      ])
      .nullable(),
    /** Only for `rearrange`. */
    rearrange: z
      .strictObject({ request: RearrangeRequestSchema, analysis: SongAnalysisShape })
      .nullable(),
  })
  .meta({ id: "Lease" });

export const ProgressSchema = z
  .strictObject({ stage: JobStageSchema, progress: z.number().min(0).max(1) })
  .meta({ id: "Progress" });

/** What our models measured, before anything is snapped to bars. Times are audio ms. */
export const InterpretRequestSchema = z
  .strictObject({
    durationMs: z.number().min(0),
    beatsMs: z.array(z.number().min(0)).max(8000),
    /** Indexes into `beatsMs`. */
    downbeats: z.array(z.int().min(0)).max(4000),
    chords: z
      .array(
        z
          .strictObject({
            startMs: z.number().min(0),
            endMs: z.number().min(0),
            symbol: ChordSymbolSchema,
            confidence: z.number().min(0).max(1),
          })
          .meta({ id: "MeasuredChord" }),
      )
      .max(4000),
    notes: z
      .array(
        z
          .strictObject({
            startMs: z.number().min(0),
            endMs: z.number().min(0),
            midi: z.int().min(0).max(127),
            confidence: z.number().min(0).max(1),
          })
          .meta({ id: "MeasuredNote" }),
      )
      .max(12000),
  })
  .meta({ id: "InterpretRequest" });

/** Already validated by the API: every index exists and every symbol parses. */
export const InterpretationSchema = z
  .strictObject({
    /** The whole progression in order, each chord lasting until the next one. */
    chords: z
      .array(
        z
          .strictObject({ startBeat: z.int().min(0), symbol: ChordSymbolSchema })
          .meta({ id: "InterpretedChord" }),
      )
      .max(4000),
    /** Indexes into `notes` that were not really played. */
    falseNotes: z.array(z.int().min(0)).max(12000),
    sections: z
      .array(
        z
          .strictObject({ startBeat: z.int().min(0), name: z.string().min(1).max(60) })
          .meta({ id: "InterpretedSection" }),
      )
      .max(40),
    /** A hint for the ranking, never a decision. */
    tuningHint: z
      .strictObject({
        tuningId: z.string().max(40),
        capo: CapoSchema,
        reason: z.string().min(1).max(160),
      })
      .nullable(),
    style: z.enum(["fingerpicking", "strumming", "mixed"]).nullable(),
  })
  .meta({ id: "Interpretation" });

export const CompleteSchema = z
  .strictObject({
    /** Required for `analyze` and `rearrange`, null for `separate`. */
    analysis: SongAnalysisShape.nullable(),
  })
  .meta({ id: "Complete" });

export const FailSchema = z
  .strictObject({
    code: ErrorCodeSchema,
    /** Shown to the user. No paths, URLs, stack traces or command output. */
    message: z.string().max(300),
    retryable: z.boolean(),
  })
  .meta({ id: "Fail" });

export type LeaseRequest = z.infer<typeof LeaseRequestSchema>;
export type Lease = z.infer<typeof LeaseSchema>;
export type Progress = z.infer<typeof ProgressSchema>;
export type Complete = z.infer<typeof CompleteSchema>;
export type Fail = z.infer<typeof FailSchema>;
export type InterpretRequest = z.infer<typeof InterpretRequestSchema>;
export type Interpretation = z.infer<typeof InterpretationSchema>;
