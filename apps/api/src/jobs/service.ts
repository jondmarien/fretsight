import {
  type AstraRun,
  type Complete,
  type ErrorCode,
  type Fail,
  findSongProblems,
  type Interpretation,
  type JobKind,
  type Lease,
  type Progress,
  type RearrangeRequest,
  type SongAnalysis,
  type TrackKind,
} from "@fretsight/schema";
import { and, asc, count, eq, inArray, isNull, lte } from "drizzle-orm";
import type { Config } from "../config.ts";
import { type Db, type Tx, writeTransaction } from "../db/client.ts";
import { job, song, stagedTrack, track } from "../db/schema.ts";
import { HttpError } from "../errors.ts";
import type { Logger } from "../log.ts";
import { mediaExpiry } from "../media/expiry.ts";
import { assertRoom } from "../media/storage.ts";
import type { MediaStore } from "../media/store.ts";
import { findHiddenNotes, type HiddenNote, restoreHiddenNotes } from "../songs/hidden-notes.ts";
import { newToken, secretsMatch, sha256 } from "../security.ts";
import type { JobSignal } from "./signal.ts";

export const LEASE_SECONDS = 60;
export const MAX_ATTEMPTS = 3;

/** Failures the user can get past by sending a file. */
const NEEDS_AUDIO: ReadonlySet<ErrorCode> = new Set([
  "youtube_blocked",
  "youtube_unavailable",
  "ytdlp_disabled",
]);
/** `rearrange` has its own worker lane and its own limit, so a tuning change never waits for a song. */
const HEAVY: JobKind[] = ["analyze", "separate"];
const LIGHT: JobKind[] = ["rearrange"];

export const YTDLP_DISABLED = {
  errorCode: "ytdlp_disabled",
  errorMessage:
    "Downloading from YouTube is turned off on this server. Add an audio file to continue.",
} as const;

type JobRow = typeof job.$inferSelect;
type SongRow = typeof song.$inferSelect;

export interface LeaseCredentials {
  jobId: string;
  leaseToken: string;
}

/** A request for the setup the song already has gives nothing to finger, so nothing is restored. */
function rearrangeInput(
  analysis: SongAnalysis,
  { hiddenNotes }: Pick<SongRow, "hiddenNotes">,
  { tuning, capo, transpose }: RearrangeRequest,
): SongAnalysis {
  const isUnchanged =
    capo === analysis.capo &&
    transpose === analysis.transpose &&
    tuning.strings.every((pitch, i) => pitch === analysis.tuning.strings[i]);
  return isUnchanged ? analysis : restoreHiddenNotes(analysis, hiddenNotes);
}

const leaseGone = (): HttpError =>
  new HttpError(409, "conflict", "This lease is no longer valid. Stop working on the job.");

interface JobsDeps {
  db: Db;
  store: MediaStore;
  signal: JobSignal;
  config: Pick<
    Config,
    "maxDurationMs" | "ytdlpEnabled" | "mediaTtlHours" | "maxActiveJobsPerUser" | "maxAudioBytes"
  >;
  now: () => number;
  log: Logger;
  /** Whether the check of this person's songs can use the sound. */
  wantsRecording: (ownerId: string) => boolean;
}

export class JobService {
  constructor(private readonly deps: JobsDeps) {}

  /**
   * Adds a job inside the caller's transaction, which must have checked that `ownerId` owns the song.
   * Call `announce` after it commits. A new `rearrange` replaces one that has not finished.
   */
  enqueue(
    tx: Tx,
    { songId, ownerId, kind }: { songId: string; ownerId: string; kind: JobKind },
    rearrange: RearrangeRequest | null = null,
  ): void {
    if (kind === "rearrange")
      tx.delete(job)
        .where(and(eq(job.songId, songId), eq(job.kind, kind)))
        .run();
    this.assertCapacity(tx, ownerId, kind, { songId });
    tx.insert(job)
      .values({ id: crypto.randomUUID(), songId, kind, rearrange, createdAt: this.deps.now() })
      .run();
  }

  announce(): void {
    this.deps.signal.notify();
  }

  /**
   * For work, and for the audio it makes. `pending` counts jobs that are certain to follow but have no
   * row yet. `songId` is the song it is for, if there is one already.
   */
  assertCapacity(
    tx: Tx | Db,
    ownerId: string,
    kind: JobKind,
    { pending = 0, songId }: { pending?: number; songId?: string | undefined } = {},
  ): void {
    const lane = LIGHT.includes(kind) ? LIGHT : HEAVY;
    const active = tx
      .select({ total: count() })
      .from(job)
      .innerJoin(song, eq(song.id, job.songId))
      .where(and(eq(song.ownerId, ownerId), inArray(job.kind, lane)))
      .get();
    if ((active?.total ?? 0) + pending >= this.deps.config.maxActiveJobsPerUser)
      throw new HttpError(
        429,
        "too_many_jobs",
        "You already have several songs in progress. Wait for one to finish.",
      );
    const { store, config } = this.deps;
    if (kind !== "rearrange") assertRoom(tx, store, config.maxAudioBytes, ownerId, songId);
  }

  /** Hands the oldest waiting job to a worker, or returns null when there is nothing to do. */
  lease(kinds: JobKind[], canRecord: boolean): Lease | null {
    this.reclaimExpired();
    return writeTransaction(this.deps.db, (tx) => {
      for (;;) {
        const next = tx
          .select()
          .from(job)
          .innerJoin(song, eq(song.id, job.songId))
          .where(and(isNull(job.leaseHash), inArray(job.kind, kinds)))
          .orderBy(asc(job.createdAt), asc(job.id))
          .limit(1)
          .get();
        if (!next) return null;
        const lease = this.#start(tx, next.job, next.song, canRecord);
        if (lease) return lease;
      }
    });
  }

  /** Renews the lease and records how far the job is. */
  progress(lease: LeaseCredentials, { stage, progress }: Progress): void {
    writeTransaction(this.deps.db, (tx) => {
      const current = this.#requireLease(tx, lease);
      tx.update(job)
        .set({ stage, progress, leaseExpiresAt: this.#leaseEnd() })
        .where(eq(job.id, current.id))
        .run();
    });
  }

  /** The stored file the job works on. Also renews the lease, because the download comes next. */
  sourceFile(lease: LeaseCredentials): string {
    return writeTransaction(this.deps.db, (tx) => {
      const current = this.#renew(tx, lease);
      const row = tx
        .select({ file: song.sourceFile })
        .from(song)
        .where(eq(song.id, current.songId))
        .get();
      if (!row?.file) throw new HttpError(404, "not_found", "This job has no source file.");
      return row.file;
    });
  }

  renew(lease: LeaseCredentials): void {
    writeTransaction(this.deps.db, (tx) => void this.#renew(tx, lease));
  }

  /**
   * The song to interpret, or null when this attempt has asked before: every answer costs its owner
   * money, and a worker that misbehaves must not be able to spend it all. `known` is the answer an
   * earlier attempt got to the same evidence.
   */
  beginInterpretation(
    lease: LeaseCredentials,
    evidenceHash: string,
  ):
    | (Pick<SongRow, "ownerId" | "title" | "artist"> & {
        songId: string;
        known: Interpretation | null;
      })
    | null {
    return writeTransaction(this.deps.db, (tx) => {
      const current = this.#renew(tx, lease);
      if (current.kind !== "analyze")
        throw new HttpError(
          400,
          "invalid_request",
          `A ${current.kind} job has nothing to interpret.`,
        );
      if (current.interpretedAttempt === current.attempt) return null;
      tx.update(job)
        .set({ interpretedAttempt: current.attempt })
        .where(eq(job.id, current.id))
        .run();
      const { ownerId, title, artist } = this.#song(tx, current.songId);
      const known = current.evidenceHash === evidenceHash ? current.interpretation : null;
      return { songId: current.songId, ownerId, title, artist, known };
    });
  }

  /** Whether the job is still in the hands of this worker. Changes nothing. */
  isLeased(lease: LeaseCredentials): boolean {
    return this.deps.db.transaction((tx) => this.#findLease(tx, lease) !== null);
  }

  /**
   * Keeps on the song what Astra did. Null = it was not asked. The cost of every attempt adds up, also
   * of one that lost its lease meanwhile, but what that one found out no longer counts.
   */
  finishInterpretation(
    lease: LeaseCredentials,
    songId: string,
    run: AstraRun | null,
    answer: { evidenceHash: string; interpretation: Interpretation | null },
  ): void {
    const isLeased = writeTransaction(this.deps.db, (tx) => {
      const isCurrent = this.#findLease(tx, lease) !== null;
      if (isCurrent) {
        const { id } = this.#renew(tx, lease);
        tx.update(job).set(answer).where(eq(job.id, id)).run();
      }
      const before = tx.select({ astra: song.astra }).from(song).where(eq(song.id, songId)).get();
      const costUsd = (before?.astra?.costUsd ?? 0) + (run?.costUsd ?? 0);
      const result = isCurrent ? run : (before?.astra ?? null);
      if (before && (isCurrent || costUsd > 0))
        this.#touchSong(tx, songId, {
          astra:
            result || costUsd > 0
              ? { outcome: result?.outcome ?? "failed", tips: [...(result?.tips ?? [])], costUsd }
              : null,
        });
      return isCurrent;
    });
    if (!isLeased) throw leaseGone();
  }

  /**
   * Registers a finished track upload. The lease is checked again here because it may have been lost,
   * or the song deleted, while the body was arriving.
   */
  async stageTrack(lease: LeaseCredentials, kind: TrackKind, file: string): Promise<void> {
    const { db, store } = this.deps;
    let replaced: string | undefined;
    try {
      replaced = writeTransaction(db, (tx) => {
        const { id: jobId, kind: jobKind } = this.#renew(tx, lease);
        if (jobKind === "rearrange")
          throw new HttpError(400, "invalid_request", "A rearrange job has no tracks.");
        const slot = and(eq(stagedTrack.jobId, jobId), eq(stagedTrack.kind, kind));
        const previous = tx.delete(stagedTrack).where(slot).returning().get();
        tx.insert(stagedTrack).values({ jobId, kind, file }).run();
        return previous?.file;
      });
    } catch (error) {
      await store.remove([file]);
      throw error;
    }
    if (replaced) await store.remove([replaced]);
  }

  async complete(lease: LeaseCredentials, { analysis }: Complete): Promise<void> {
    const { db, store, log } = this.deps;
    const problems = analysis ? findSongProblems(analysis) : [];
    const { unused, requeued } = writeTransaction(db, (tx) => {
      const current = this.#requireLease(tx, lease);
      const target = this.#song(tx, current.songId);
      if ((analysis === null) !== (current.kind === "separate"))
        throw new HttpError(400, "invalid_request", `Wrong result for a ${current.kind} job.`);
      if (problems.length > 0) {
        log.error("worker sent an invalid analysis", { jobId: current.id, first: problems[0] });
        throw new HttpError(400, "invalid_request", "The analysis breaks the song rules.");
      }
      if (current.kind === "rearrange" && target.revision !== current.baseRevision) {
        // The song was edited meanwhile. That is not the worker's fault, so the attempt is given back.
        this.#requeue(tx, current, current.attempt - 1);
        return { unused: [], requeued: true };
      }
      const files = current.kind === "rearrange" ? [] : this.#publishMedia(tx, current, target);
      this.#finish(tx, current, target, analysis);
      return { unused: files, requeued: false };
    });
    if (requeued) this.announce();
    await store.remove(unused);
  }

  async fail(lease: LeaseCredentials, { code, message, retryable }: Fail): Promise<void> {
    const { db, store } = this.deps;
    const unused = writeTransaction(db, (tx) => {
      const current = this.#requireLease(tx, lease);
      return retryable && current.attempt < MAX_ATTEMPTS
        ? this.#requeue(tx, current, current.attempt)
        : this.#giveUp(tx, current, code, message);
    });
    this.announce();
    await store.remove(unused);
  }

  /** Puts jobs whose worker went silent back in the queue, or fails them after the last attempt. */
  reclaimExpired(): void {
    const { db, store, now, log } = this.deps;
    const unused = writeTransaction(db, (tx) => {
      const expired = tx.select().from(job).where(lte(job.leaseExpiresAt, now())).all();
      return expired.flatMap((current) => {
        log.warn("lease expired", { jobId: current.id, attempt: current.attempt });
        return current.attempt < MAX_ATTEMPTS
          ? this.#requeue(tx, current, current.attempt)
          : this.#giveUp(
              tx,
              current,
              "worker_lost",
              "The analysis stopped responding several times. Try again later.",
            );
      });
    });
    void store.remove(unused);
  }

  /** Returns null, after failing the job, when it cannot be worked on with the current settings. */
  #start(tx: Tx, row: JobRow, target: SongRow, canRecord: boolean): Lease | null {
    const { config } = this.deps;
    const isRearrange = row.kind === "rearrange";
    if (!isRearrange && !target.sourceFile && !(target.youtubeId && config.ytdlpEnabled)) {
      this.#giveUp(tx, row, YTDLP_DISABLED.errorCode, YTDLP_DISABLED.errorMessage);
      return null;
    }

    const leaseToken = newToken();
    const attempt = row.attempt + 1;
    tx.update(job)
      .set({
        attempt,
        leaseHash: sha256(leaseToken),
        leaseExpiresAt: this.#leaseEnd(),
        baseRevision: target.revision,
      })
      .where(eq(job.id, row.id))
      .run();
    if (row.kind === "analyze") this.#touchSong(tx, target.id, { status: "processing" });

    return {
      jobId: row.id,
      leaseToken,
      leaseSeconds: LEASE_SECONDS,
      kind: row.kind,
      attempt,
      title: target.title,
      artist: target.artist,
      maxDurationMs: config.maxDurationMs,
      ...(canRecord &&
        row.kind === "analyze" &&
        this.deps.wantsRecording(target.ownerId) && { wantsRecording: true }),
      source: isRearrange
        ? null
        : target.sourceFile || !target.youtubeId
          ? { type: "file" }
          : { type: "youtube", videoId: target.youtubeId },
      rearrange:
        row.rearrange && target.analysis
          ? {
              request: row.rearrange,
              analysis: rearrangeInput(target.analysis, target, row.rearrange),
            }
          : null,
    };
  }

  #leaseEnd(): number {
    return this.deps.now() + LEASE_SECONDS * 1000;
  }

  /**
   * Missing job, wrong token and expired lease look the same to the caller. A deleted song takes its
   * jobs with it, so a worker that finishes too late ends up here as well.
   */
  #requireLease(tx: Tx, lease: LeaseCredentials): JobRow {
    const row = this.#findLease(tx, lease);
    if (!row) throw leaseGone();
    return row;
  }

  #findLease(tx: Tx, { jobId, leaseToken }: LeaseCredentials): JobRow | null {
    const row = tx.select().from(job).where(eq(job.id, jobId)).get();
    if (!row?.leaseHash || !secretsMatch(sha256(leaseToken), row.leaseHash)) return null;
    return (row.leaseExpiresAt ?? 0) > this.deps.now() ? row : null;
  }

  #renew(tx: Tx, lease: LeaseCredentials): JobRow {
    const current = this.#requireLease(tx, lease);
    tx.update(job).set({ leaseExpiresAt: this.#leaseEnd() }).where(eq(job.id, current.id)).run();
    return current;
  }

  #song(tx: Tx, id: string): SongRow {
    const row = tx.select().from(song).where(eq(song.id, id)).get();
    if (!row) throw leaseGone();
    return row;
  }

  #touchSong(tx: Tx, id: string, values: Partial<SongRow>): void {
    tx.update(song)
      .set({ ...values, updatedAt: this.deps.now() })
      .where(eq(song.id, id))
      .run();
  }

  /** Returns the files the dropped attempt had already sent. */
  #requeue(tx: Tx, current: JobRow, attempt: number): string[] {
    const staged = this.#dropStaged(tx, current.id);
    tx.update(job)
      .set({ attempt, leaseHash: null, leaseExpiresAt: null, stage: "queued", progress: 0 })
      .where(eq(job.id, current.id))
      .run();
    if (current.kind === "analyze") this.#touchSong(tx, current.songId, { status: "queued" });
    return staged;
  }

  #giveUp(tx: Tx, current: JobRow, errorCode: ErrorCode, errorMessage: string): string[] {
    const staged = this.#dropStaged(tx, current.id);
    tx.delete(job).where(eq(job.id, current.id)).run();
    // The other kinds work on a song that is ready, and it stays usable when they fail.
    const status = NEEDS_AUDIO.has(errorCode) ? "needs_audio" : "failed";
    this.#touchSong(tx, current.songId, {
      errorCode,
      errorMessage,
      ...(current.kind === "analyze" ? { status } : {}),
    });
    return staged;
  }

  #dropStaged(tx: Tx, jobId: string): string[] {
    const rows = tx.delete(stagedTrack).where(eq(stagedTrack.jobId, jobId)).returning().all();
    return rows.map((row) => row.file);
  }

  /** Swaps in the new set of tracks and returns the files nothing points at any more. */
  #publishMedia(tx: Tx, current: JobRow, target: SongRow): string[] {
    const { config, now } = this.deps;
    const staged = tx
      .delete(stagedTrack)
      .where(eq(stagedTrack.jobId, current.id))
      .returning()
      .all();
    // Tracks are all that `separate` makes, and the swap below would delete the ones there are.
    if (current.kind === "separate" && staged.length === 0)
      throw new HttpError(400, "invalid_request", "A separate job must send tracks.");
    const old = tx.delete(track).where(eq(track.songId, target.id)).returning().all();
    for (const { kind, file } of staged)
      tx.insert(track).values({ songId: target.id, kind, file, createdAt: now() }).run();
    this.#touchSong(tx, target.id, {
      sourceFile: null,
      mediaExpiresAt:
        staged.length > 0 ? mediaExpiry(tx, target.ownerId, now(), config.mediaTtlHours) : null,
      ...(staged.length > 0 ? { audioRemoved: false } : {}),
    });
    return [...old.map((row) => row.file), ...(target.sourceFile ? [target.sourceFile] : [])];
  }

  #hiddenAfter(current: JobRow, target: SongRow, analysis: SongAnalysis): HiddenNote[] | null {
    if (!current.rearrange || !target.analysis) return null;
    const input = rearrangeInput(target.analysis, target, current.rearrange);
    // Nothing was restored for the same setup, so what was hidden still is.
    return input === target.analysis && target.hiddenNotes?.length
      ? target.hiddenNotes
      : findHiddenNotes(input, analysis, target.hiddenNotes);
  }

  #finish(tx: Tx, current: JobRow, target: SongRow, analysis: SongAnalysis | null): void {
    tx.delete(job).where(eq(job.id, current.id)).run();
    const artist = target.artist ?? analysis?.artist ?? null;
    // An error stays: it was cleared when this job was queued, so it is from another job since then.
    this.#touchSong(tx, target.id, {
      status: "ready",
      ...(analysis && {
        analysis: { ...analysis, title: target.title, artist },
        hiddenNotes: this.#hiddenAfter(current, target, analysis),
        artist,
        durationMs: analysis.durationMs,
        revision: target.revision + 1,
      }),
    });
  }
}
