import { z } from "zod";
import { EditSchema, RearrangeRequestSchema } from "./edits.ts";
import {
  ArrangementSchema,
  CapoSchema,
  ChordEventSchema,
  SectionSchema,
  SongAnalysisSchema,
  TuningSchema,
  TuningSuggestionSchema,
} from "./song.ts";

export const SongStatusSchema = z.enum(["queued", "processing", "ready", "failed", "needs_audio"]);
export const SourceKindSchema = z.enum(["youtube", "upload", "recording"]);
/** What the player can switch between. `guitar` is the isolated stem. */
export const TrackKindSchema = z.enum(["original", "instrumental", "guitarless", "guitar"]);
export const JobKindSchema = z.enum(["analyze", "separate", "rearrange"]);
export const JobStageSchema = z.enum([
  "queued",
  "ingest",
  "separate",
  "beats",
  "chords",
  "notes",
  "arrange",
  "review",
  "finish",
]);

export const ErrorCodeSchema = z.enum([
  "unauthorized",
  "forbidden",
  "not_found",
  "invalid_request",
  "conflict",
  "too_large",
  "unsupported_media",
  "rate_limited",
  "youtube_unavailable",
  "youtube_blocked",
  "ytdlp_disabled",
  "too_long",
  "no_audio",
  "analysis_failed",
  "worker_lost",
  "internal",
]);
export const ApiErrorSchema = z.object({
  error: z.object({ code: ErrorCodeSchema, message: z.string() }),
});

export const YouTubeInfoSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string(),
  channel: z.string(),
});

export const JobViewSchema = z.object({
  id: z.string(),
  kind: JobKindSchema,
  stage: JobStageSchema,
  /** 0 to 1 over the whole job. */
  progress: z.number().min(0).max(1),
  createdAt: z.int(),
});

export const TrackSchema = z.object({
  kind: TrackKindSchema,
  /** Same-origin, cookie-authenticated, supports Range. */
  url: z.string(),
  mime: z.string(),
});

export const SongSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string().nullable(),
  status: SongStatusSchema,
  source: SourceKindSchema,
  youtube: YouTubeInfoSchema.nullable(),
  durationMs: z.number().nullable(),
  error: z.object({ code: ErrorCodeSchema, message: z.string() }).nullable(),
  job: JobViewSchema.nullable(),
  createdAt: z.int(),
  updatedAt: z.int(),
});

export const SongDetailSchema = SongSummarySchema.extend({
  /** Goes up by one with every accepted change to `analysis`. */
  revision: z.int().min(0),
  analysis: SongAnalysisSchema.nullable(),
  tracks: z.array(TrackSchema),
  mediaExpiresAt: z.int().nullable(),
  shared: z.boolean(),
});

export const CreateYouTubeSongSchema = z.strictObject({ url: z.string().min(1).max(500) });
export const PatchSongSchema = z.strictObject({
  revision: z.int().min(0),
  edits: z.array(EditSchema).min(1).max(100),
});
export const RearrangeSongSchema = RearrangeRequestSchema.extend({ revision: z.int().min(0) });
export const ShareCreatedSchema = z.object({ token: z.string(), path: z.string() });

/** The complete public payload. Built field by field in `toSharedSong`; add nothing without review. */
export const SharedSongSchema = z
  .strictObject({
    title: z.string(),
    artist: z.string().nullable(),
    key: z.strictObject({ tonic: z.string(), mode: z.enum(["major", "minor"]) }).nullable(),
    tempoBpm: z.number(),
    bars: z.array(z.strictObject({ numerator: z.int(), denominator: z.int() })),
    sections: z.array(SectionSchema),
    chords: z.array(ChordEventSchema),
    tuning: TuningSchema,
    capo: CapoSchema,
    suggestions: z.array(TuningSuggestionSchema),
    arrangements: z.array(ArrangementSchema),
  })
  .meta({ id: "SharedSong" });

export const ServerConfigSchema = z.object({
  ytdlpEnabled: z.boolean(),
  maxUploadBytes: z.int(),
  maxDurationMs: z.int(),
  mediaTtlHours: z.int(),
});

export type SongStatus = z.infer<typeof SongStatusSchema>;
export type SourceKind = z.infer<typeof SourceKindSchema>;
export type TrackKind = z.infer<typeof TrackKindSchema>;
export type JobKind = z.infer<typeof JobKindSchema>;
export type JobStage = z.infer<typeof JobStageSchema>;
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
export type YouTubeInfo = z.infer<typeof YouTubeInfoSchema>;
export type JobView = z.infer<typeof JobViewSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type SongSummary = z.infer<typeof SongSummarySchema>;
export type SongDetail = z.infer<typeof SongDetailSchema>;
export type SharedSong = z.infer<typeof SharedSongSchema>;
export type ServerConfig = z.infer<typeof ServerConfigSchema>;
