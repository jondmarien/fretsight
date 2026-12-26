import { z } from "zod";
import { EditSchema, RearrangeRequestSchema } from "./edits.ts";
import { EndpointSchema, EndpointUrlSchema } from "./endpoint.ts";
import { ArrangementIdSchema, SongAnalysisSchema } from "./song.ts";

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
  "too_many_jobs",
  "storage_full",
  "promise_needed",
  "audio_expired",
  "youtube_unavailable",
  "youtube_blocked",
  "lyrics_unavailable",
  "ytdlp_disabled",
  "too_long",
  "no_audio",
  "analysis_failed",
  "worker_lost",
  "astra_unavailable",
  "astra_key_rejected",
  "astra_no_credit",
  "astra_over_cap",
  "astra_failed",
  "endpoint_unreachable",
  "endpoint_address",
  "endpoint_key",
  "endpoint_model",
  "endpoint_context",
  "endpoint_slow",
  "endpoint_credit",
  "endpoint_refused",
  "internal",
]);
export const ApiErrorSchema = z.object({
  /** With `conflict`: the current revision of the song. */
  revision: z.int().optional(),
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

export const LyricLineSchema = z.object({
  /** On the clock of the recording. A line lasts until the next one starts. */
  atMs: z.number().min(0),
  /** Empty where the singing stops for a while. */
  text: z.string(),
  /** When each word of the text starts, for the few songs where somebody has timed them. */
  wordsMs: z.array(z.number().min(0)).optional(),
});
export const LyricsSchema = z.object({
  /** Empty when nobody has written down this song yet. */
  lines: z.array(LyricLineSchema),
  /** Set when the words belong to another recording of the song. Then their times are only rough. */
  otherVersion: z.object({ title: z.string(), durationMs: z.number() }).nullable(),
});

export const AstraRunSchema = z.object({
  outcome: z.enum(["used", "failed", "over_cap"]),
  costUsd: z.number().min(0),
  /** Up to three short playing tips for this song. */
  tips: z.array(z.string().max(240)).max(3),
});

export const SongDetailSchema = SongSummarySchema.extend({
  /** Goes up by one with every accepted change to `analysis`. */
  revision: z.int().min(0),
  analysis: SongAnalysisSchema.nullable(),
  tracks: z.array(TrackSchema),
  mediaExpiresAt: z.int().nullable(),
  /** The admin deleted the audio to free up space. False again once there is new audio. */
  audioRemoved: z.boolean(),
  /** What Astra did for the last analysis. Null when it was never asked. */
  astra: AstraRunSchema.nullable(),
});

export const CreateYouTubeSongSchema = z.strictObject({
  url: z.string().min(1).max(500),
  /** `UPLOAD_PROMISE.version`. Without it a public server answers `promise_needed`. */
  promise: z.unknown().optional(),
});
export const PatchSongSchema = z.strictObject({
  revision: z.int().min(0),
  edits: z.array(EditSchema).min(1).max(100),
});
export const RearrangeSongSchema = RearrangeRequestSchema.extend({ revision: z.int().min(0) });

export const ServerConfigSchema = z.object({
  /** Strangers can have an account, so every upload needs the promise. */
  publicServer: z.boolean(),
  ytdlpEnabled: z.boolean(),
  /** Whether songs can show their words, which are looked up at LRCLIB. */
  lyricsEnabled: z.boolean(),
  maxUploadBytes: z.int(),
  maxDurationMs: z.int(),
  mediaTtlHours: z.int(),
  /** Audio each person may have. Not for the admin. */
  maxAudioBytes: z.int(),
});

/**
 * Astra settings of the signed-in user. Keys are write-only.
 *
 *   GET    /api/astra                 AstraStatus
 *   PUT    /api/astra/key             SaveAstraKey -> AstraStatus (checked with a free request first)
 *   DELETE /api/astra/key             AstraStatus
 *   PATCH  /api/astra                 AstraSettings -> AstraStatus
 *   PUT    /api/astra/endpoint        SaveEndpoint -> AstraStatus, and Plucky uses it from then on
 *   DELETE /api/astra/endpoint        AstraStatus
 *   DELETE /api/astra/endpoint/key    AstraStatus. Everything else about it stays
 *   POST   /api/astra/endpoint/test   TestEndpoint -> EndpointTest. Saves nothing
 *   PUT    /api/astra/provider        AstraProvider -> AstraStatus
 *   GET    /api/users                 UserView[], admin only
 *   PATCH  /api/users/{id}            UserChange -> UserView, admin only
 *   GET    /api/storage               UserStorage[], admin only, nobody without audio
 *   DELETE /api/storage/{songId}      deletes the audio of anybody's song, admin only
 *   POST   /api/songs/{id}/coach      CoachRequest -> CoachReply
 */
export const AstraStatusSchema = z.object({
  /** What answers this user: their own OpenAI key, their own AI, or nothing. */
  source: z.enum(["own", "endpoint", "none"]),
  /** Last four characters of the user's own OpenAI key, also while something else answers. */
  keyHint: z.string().length(4).nullable(),
  /** This calendar month (UTC). */
  spentUsd: z.number().min(0),
  /** The user's own cap. Null = none. */
  capUsd: z.number().min(0).nullable(),
  /** Set when the last call failed because of the key, until one succeeds. */
  problem: z.enum(["key_rejected", "no_credit", "over_cap"]).nullable(),
  /** The user's own AI, also while something else answers. Always null on a public server. */
  endpoint: EndpointSchema.extend({ hasKey: z.boolean() }).nullable(),
});
export const SaveAstraKeySchema = z.strictObject({
  key: z
    .string()
    .trim()
    .regex(/^sk-[A-Za-z0-9_-]{20,300}$/, "Not an OpenAI API key"),
});
const EndpointKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  // It goes into a header.
  .regex(/^[\x21-\x7e]+$/, "Not an API key")
  .nullable()
  // Left out: the saved one stays, as long as the address does.
  .optional();
export const SaveEndpointSchema = z.strictObject({
  ...EndpointSchema.shape,
  key: EndpointKeySchema,
});
export const TestEndpointSchema = z.strictObject({
  url: EndpointUrlSchema,
  /** Null = only ask which models there are. */
  model: EndpointSchema.shape.model.nullable(),
  key: EndpointKeySchema,
});
export const EndpointTestSchema = z.object({
  /** What the server says it has. Empty when it does not say. */
  models: z.array(z.string()),
  /** Null = it works, as far as it was tried. */
  problem: ErrorCodeSchema.nullable(),
  /** Tokens the model has room for, if the server says so. */
  contextTokens: z.int().nullable(),
});
export const AstraProviderSchema = z.strictObject({ provider: z.enum(["openai", "endpoint"]) });
export const AstraSettingsSchema = z.strictObject({
  capUsd: z.number().min(0.5).max(1000).nullable(),
});
export const UserViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  admin: z.boolean(),
  /** The audio of this user's songs never expires. */
  keepAudio: z.boolean(),
});
/** The songs of one user that have audio, largest first. */
export const UserStorageSchema = z.object({
  userId: z.string(),
  songs: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      artist: z.string().nullable(),
      bytes: z.int().min(0),
    }),
  ),
});
export const UserChangeSchema = z.strictObject({ keepAudio: z.boolean() });

export const CoachRequestSchema = z.strictObject({
  revision: z.int().min(0),
  arrangement: ArrangementIdSchema,
  message: z.string().trim().min(1).max(1000),
  /** What the player has selected. `endBar` is exclusive. Null = whole song. */
  range: z.strictObject({ startBar: z.int().min(0), endBar: z.int().min(1) }).nullable(),
  /** Earlier turns of this conversation, oldest first. Kept by the browser, not the server. */
  history: z
    .array(
      z.strictObject({
        role: z.enum(["player", "coach"]),
        text: z.string().max(3000),
        /** Which bars an answer of the coach wanted to change, and what the player did with that. */
        proposal: z
          .strictObject({
            startBar: z.int().min(0),
            endBar: z.int().min(1),
            decision: z.enum(["accepted", "discarded", "open"]),
            /** Only of the latest one, and only while it is open. */
            edits: z.array(EditSchema).max(100).optional(),
          })
          .optional(),
      }),
    )
    .max(8),
});
export const CoachReplySchema = z.object({
  text: z.string(),
  /** Validated and playable, but not applied. The player accepts it through PATCH. */
  proposal: z
    .object({ summary: z.string(), revision: z.int(), edits: z.array(EditSchema).min(1).max(100) })
    .nullable(),
  costUsd: z.number().min(0),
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
export type ServerConfig = z.infer<typeof ServerConfigSchema>;
export type LyricLine = z.infer<typeof LyricLineSchema>;
export type Lyrics = z.infer<typeof LyricsSchema>;
export type AstraRun = z.infer<typeof AstraRunSchema>;
export type AstraStatus = z.infer<typeof AstraStatusSchema>;
export type SaveAstraKey = z.infer<typeof SaveAstraKeySchema>;
export type SaveEndpoint = z.infer<typeof SaveEndpointSchema>;
export type TestEndpoint = z.infer<typeof TestEndpointSchema>;
export type EndpointTest = z.infer<typeof EndpointTestSchema>;
export type AstraProvider = z.infer<typeof AstraProviderSchema>["provider"];
export type AstraSettings = z.infer<typeof AstraSettingsSchema>;
export type UserView = z.infer<typeof UserViewSchema>;
export type UserChange = z.infer<typeof UserChangeSchema>;
export type UserStorage = z.infer<typeof UserStorageSchema>;
export type CoachRequest = z.infer<typeof CoachRequestSchema>;
export type CoachReply = z.infer<typeof CoachReplySchema>;
