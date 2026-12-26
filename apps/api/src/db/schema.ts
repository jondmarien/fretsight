import type {
  AstraProvider,
  AstraRun,
  AstraStatus,
  ErrorCode,
  Interpretation,
  JobKind,
  JobStage,
  PracticePlace,
  RearrangeRequest,
  SongAnalysis,
  SongStatus,
  SourceKind,
  TrackKind,
} from "@fretsight/schema";
import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { HiddenNote } from "../songs/hidden-notes.ts";

const date = (name: string) => integer(name, { mode: "timestamp_ms" });

// Better Auth owns the shape of the next four tables. Property names are its field names.

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
  role: text("role").$type<"admin" | "member">().notNull().default("member"),
  /** The admin switched off the expiry of this user's audio. An admin's own never expires. */
  keepAudio: integer("keep_audio", { mode: "boolean" }).notNull().default(false),
  /**
   * An invite is used when a user row points at it. The unique index is what makes consuming one
   * atomic: creating the account and spending the invite are the same insert.
   */
  inviteId: text("invite_id")
    .notNull()
    .unique()
    .references((): AnySQLiteColumn => invite.id),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: date("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: date("created_at").notNull(),
    updatedAt: date("updated_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_user_idx").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: date("access_token_expires_at"),
    refreshTokenExpiresAt: date("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: date("created_at").notNull(),
    updatedAt: date("updated_at").notNull(),
  },
  (table) => [index("account_user_idx").on(table.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: date("expires_at").notNull(),
    createdAt: date("created_at").notNull(),
    updatedAt: date("updated_at").notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

// Ours. Times are epoch milliseconds, as in the API contract.

export const invite = sqliteTable("invite", {
  id: text("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const song = sqliteTable(
  "song",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    artist: text("artist"),
    status: text("status").$type<SongStatus>().notNull(),
    source: text("source").$type<SourceKind>().notNull(),
    youtubeId: text("youtube_id"),
    youtubeTitle: text("youtube_title"),
    youtubeChannel: text("youtube_channel"),
    durationMs: real("duration_ms"),
    errorCode: text("error_code").$type<ErrorCode>(),
    errorMessage: text("error_message"),
    revision: integer("revision").notNull().default(0),
    analysis: text("analysis", { mode: "json" }).$type<SongAnalysis>(),
    /** Notes of the original that the current tuning and capo cannot play as they were heard. */
    hiddenNotes: text("hidden_notes", { mode: "json" }).$type<HiddenNote[]>(),
    /** File the user sent, kept until a job has turned it into tracks. */
    sourceFile: text("source_file"),
    /** Null without audio, and for owners whose audio is kept. */
    mediaExpiresAt: integer("media_expires_at"),
    /** The admin deleted the audio, so the owner is told so instead of that it expired. */
    audioRemoved: integer("audio_removed", { mode: "boolean" }).notNull().default(false),
    astra: text("astra", { mode: "json" }).$type<AstraRun>(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("song_owner_idx").on(table.ownerId, table.createdAt),
    index("song_media_expiry_idx").on(table.mediaExpiresAt),
  ],
);

export const track = sqliteTable(
  "track",
  {
    songId: text("song_id")
      .notNull()
      .references(() => song.id, { onDelete: "cascade" }),
    kind: text("kind").$type<TrackKind>().notNull(),
    file: text("file").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.songId, table.kind] })],
);

/** Unfinished work only. A job that ends is deleted, and its outcome is on the song. */
export const job = sqliteTable(
  "job",
  {
    id: text("id").primaryKey(),
    songId: text("song_id")
      .notNull()
      .references(() => song.id, { onDelete: "cascade" }),
    kind: text("kind").$type<JobKind>().notNull(),
    stage: text("stage").$type<JobStage>().notNull().default("queued"),
    progress: real("progress").notNull().default(0),
    attempt: integer("attempt").notNull().default(0),
    /** Null while queued. */
    leaseHash: text("lease_hash"),
    leaseExpiresAt: integer("lease_expires_at"),
    rearrange: text("rearrange", { mode: "json" }).$type<RearrangeRequest>(),
    /** Song revision handed to the worker, to notice edits made while it was working. */
    baseRevision: integer("base_revision"),
    /** The attempt that last asked Astra. One attempt may ask once, because every answer costs money. */
    interpretedAttempt: integer("interpreted_attempt").notNull().default(0),
    /** What Astra said and what it was asked, so that a retry does not pay for the same answer. */
    interpretation: text("interpretation", { mode: "json" }).$type<Interpretation>(),
    evidenceHash: text("evidence_hash"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("job_song_kind_idx").on(table.songId, table.kind),
    index("job_queue_idx")
      .on(table.createdAt)
      .where(sql`${table.leaseHash} IS NULL`),
  ],
);

/** Tracks a worker has sent for a running job. Published all at once when the job completes. */
export const stagedTrack = sqliteTable(
  "staged_track",
  {
    jobId: text("job_id")
      .notNull()
      .references(() => job.id, { onDelete: "cascade" }),
    kind: text("kind").$type<TrackKind>().notNull(),
    file: text("file").notNull(),
  },
  (table) => [primaryKey({ columns: [table.jobId, table.kind] })],
);

/** Not used since public links were removed on 2026-12-26. The next migration can drop it. */
export const share = sqliteTable("share", {
  songId: text("song_id")
    .primaryKey()
    .references(() => song.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at").notNull(),
});

/** Astra settings that differ from the defaults. A user without a row has never changed any. */
export const astraSettings = sqliteTable("astra_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** The user's own API key, sealed by `KeyVault`. */
  sealedKey: text("sealed_key"),
  keyHint: text("key_hint"),
  /** In billionths of a dollar per month. */
  cap: integer("cap"),
  /** Not used since everybody needs a key of their own. The next migration can drop it. */
  shared: integer("shared", { mode: "boolean" }).notNull().default(false),
  problem: text("problem").$type<NonNullable<AstraStatus["problem"]>>(),
  problemAt: integer("problem_at"),
  /** What the user chose to answer them. */
  provider: text("provider").$type<AstraProvider>().notNull().default("openai"),
  /** The user's own AI server. */
  endpointUrl: text("endpoint_url"),
  /** Sealed together with the address, so it opens for no other one. */
  endpointSealedKey: text("endpoint_sealed_key"),
  endpointModel: text("endpoint_model"),
  endpointCheckSongs: integer("endpoint_check_songs", { mode: "boolean" }).notNull().default(false),
});

/** The spending ledger, in billionths of a dollar. */
export const astraCall = sqliteTable(
  "astra_call",
  {
    id: text("id").primaryKey(),
    /** Outlives the account: OpenAI bills a call all the same. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** `server` only in rows from before 2026-12-26, when the server could have a key of its own. */
    payer: text("payer").$type<"own" | "server">().notNull(),
    purpose: text("purpose").$type<"interpret" | "coach">().notNull(),
    reserved: integer("reserved").notNull(),
    /** Null until the call is over. A call the server did not live to see the end of stays null. */
    cost: integer("cost"),
    createdAt: integer("created_at").notNull(),
    settledAt: integer("settled_at"),
  },
  (table) => [
    index("astra_call_month_idx").on(table.payer, table.createdAt),
    index("astra_call_user_idx").on(table.userId, table.createdAt),
  ],
);

/** Bars that somebody practises, with a name. A song has one owner, so these are theirs alone. */
export const practiceLoop = sqliteTable(
  "practice_loop",
  {
    id: text("id").primaryKey(),
    songId: text("song_id")
      .notNull()
      .references(() => song.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startBar: integer("start_bar").notNull(),
    endBar: integer("end_bar").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("practice_loop_song_idx").on(table.songId, table.startBar)],
);

/** Where the owner of a song stopped playing. */
export const practicePlace = sqliteTable("practice_place", {
  songId: text("song_id")
    .primaryKey()
    .references(() => song.id, { onDelete: "cascade" }),
  place: text("place", { mode: "json" }).$type<PracticePlace>().notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** One row for each report, about two a minute, so that one that is sent twice counts once. */
export const practiceTime = sqliteTable(
  "practice_time",
  {
    /** Chosen by the browser. */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The player's own calendar day, such as `2026-12-25`. */
    day: text("day").notNull(),
    /** Null when the song was deleted. The time was practised all the same. */
    songId: text("song_id").references(() => song.id, { onDelete: "set null" }),
    ms: integer("ms").notNull(),
  },
  (table) => [
    index("practice_time_user_idx").on(table.userId, table.day),
    index("practice_time_song_idx").on(table.songId),
  ],
);

/** What somebody confirmed when they added a song or a recording, and when. */
export const uploadPromise = sqliteTable(
  "upload_promise",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Not a reference on purpose: it outlives the song, because a complaint can come later. */
    songId: text("song_id").notNull(),
    /** As it was at that moment. */
    title: text("title").notNull(),
    /** Of the text, see `UPLOAD_PROMISE`. */
    version: integer("version").notNull(),
    createdAt: integer("created_at").notNull(),
    songDeletedAt: integer("song_deleted_at"),
  },
  (table) => [
    index("upload_promise_song_idx").on(table.songId),
    index("upload_promise_user_idx").on(table.userId),
    index("upload_promise_deleted_idx").on(table.songDeletedAt),
  ],
);
