import { z } from "zod";
import { ErrorCodeSchema, JobKindSchema, JobStageSchema } from "./api.ts";
import { RearrangeRequestSchema } from "./edits.ts";
import { SongAnalysisShape } from "./song.ts";

/**
 * Worker protocol, version 1. All routes are under `/worker/v1` and need
 * `Authorization: Bearer <WORKER_TOKEN>`. Job routes also need `X-Lease-Token`.
 *
 *   POST /lease                          LeaseRequest -> 200 Lease | 204 nothing to do (long poll up to 20 s)
 *   POST /jobs/{id}/progress             Progress -> 204 (also renews the lease)
 *   GET  /jobs/{id}/source               the uploaded file, when source.type is "file"
 *   PUT  /jobs/{id}/tracks/{TrackKind}   raw audio/mp4 body -> 204
 *   POST /jobs/{id}/complete             Complete -> 204
 *   POST /jobs/{id}/fail                 Fail -> 204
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
