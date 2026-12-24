import type {
  ErrorCode,
  JobKind,
  JobStage,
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
    /** File the user sent, kept until a job has turned it into tracks. */
    sourceFile: text("source_file"),
    mediaExpiresAt: integer("media_expires_at"),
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

export const share = sqliteTable("share", {
  songId: text("song_id")
    .primaryKey()
    .references(() => song.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at").notNull(),
});
