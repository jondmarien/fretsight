import {
  type Edit,
  findSongProblems,
  type JobKind,
  type Promised,
  type RearrangeRequest,
  type SongAnalysis,
  type SongDetail,
  type SongSummary,
  type SourceKind,
  type TrackKind,
  type YouTubeInfo,
} from "@fretsight/schema";
import { and, desc, eq, getTableColumns } from "drizzle-orm";
import type { Config } from "../config.ts";
import { type Db, type Tx, writeTransaction } from "../db/client.ts";
import { job, song, stagedTrack, track } from "../db/schema.ts";
import { HttpError, notFound } from "../errors.ts";
import { type JobService, YTDLP_DISABLED } from "../jobs/service.ts";
import { mediaExpiry } from "../media/expiry.ts";
import type { MediaStore } from "../media/store.ts";
import { noteSongDeleted, recordPromise } from "./promises.ts";
import { songDetail, songSummary } from "./view.ts";

/** From `@fretsight/score`. Throws an error named `EditError` when an edit does not apply. */
export type ApplyEdits = (song: SongAnalysis, edits: Edit[]) => SongAnalysis;

type SongRow = typeof song.$inferSelect;

interface SongsDeps {
  db: Db;
  store: MediaStore;
  jobs: JobService;
  applyEdits: ApplyEdits;
  config: Pick<Config, "ytdlpEnabled" | "mediaTtlHours">;
  now: () => number;
}

const conflict = (message: string): HttpError => new HttpError(409, "conflict", message);
const stale = (revision: number): HttpError =>
  new HttpError(409, "conflict", "The song changed since you loaded it.", revision);
const NO_ERROR = { errorCode: null, errorMessage: null } as const;

/** Every method takes the signed-in user's id and treats other people's songs as missing. */
export class SongService {
  constructor(private readonly deps: SongsDeps) {}

  list(ownerId: string): SongSummary[] {
    const { db } = this.deps;
    const { analysis: _, ...columns } = getTableColumns(song);
    const rows = db
      .select(columns)
      .from(song)
      .where(eq(song.ownerId, ownerId))
      .orderBy(desc(song.createdAt), desc(song.id))
      .all();
    const jobs = db
      .select(getTableColumns(job))
      .from(job)
      .innerJoin(song, eq(song.id, job.songId))
      .where(eq(song.ownerId, ownerId))
      .all();
    const jobsBySong = Map.groupBy(jobs, (row) => row.songId);
    return rows.map((row) => songSummary(row, jobsBySong.get(row.id) ?? []));
  }

  get(ownerId: string, id: string): SongDetail {
    return this.deps.db.transaction((tx) => this.#detail(tx, this.#owned(tx, ownerId, id)));
  }

  createFromYouTube(ownerId: string, youtube: YouTubeInfo, promise: Promised | null): SongDetail {
    const { ytdlpEnabled } = this.deps.config;
    return this.#create(ownerId, ytdlpEnabled, promise, {
      title: youtube.title,
      // YouTube makes these channels itself, one for each artist, and one for all compilations.
      // Other channels can be anybody.
      artist: /^(?!Various Artists )(.+) - Topic$/.exec(youtube.channel)?.[1] ?? null,
      source: "youtube",
      youtubeId: youtube.videoId,
      youtubeTitle: youtube.title,
      youtubeChannel: youtube.channel,
      ...(ytdlpEnabled ? {} : YTDLP_DISABLED),
    });
  }

  /** `file` is already in the store. It is removed again if the song cannot be created. */
  createFromFile(
    ownerId: string,
    file: string,
    promise: Promised | null,
    { title, source }: { title: string; source: Exclude<SourceKind, "youtube"> },
  ): Promise<SongDetail> {
    return this.#keepingFile(file, () =>
      this.#create(ownerId, true, promise, {
        title,
        source,
        sourceFile: file,
      }),
    );
  }

  /**
   * Early refusal, so nobody sends a whole file only to learn that it was not wanted. `uploading` is
   * how many files the user is sending right now; each becomes a job when it has arrived.
   */
  assertCanUpload(ownerId: string, uploading: number, songId?: string): void {
    this.deps.jobs.assertCapacity(this.deps.db, ownerId, "analyze", { pending: uploading, songId });
  }

  assertCanAttachAudio(ownerId: string, id: string, uploading: number): void {
    const { db } = this.deps;
    db.transaction((tx) => this.#attachKind(tx, this.#owned(tx, ownerId, id)));
    this.assertCanUpload(ownerId, uploading, id);
  }

  async attachAudio(
    ownerId: string,
    id: string,
    file: string,
    promise: Promised | null,
  ): Promise<SongDetail> {
    const { db, store, jobs, now } = this.deps;
    const { detail, replaced } = await this.#keepingFile(file, () =>
      writeTransaction(db, (tx) => {
        const row = this.#owned(tx, ownerId, id);
        const kind = this.#attachKind(tx, row);
        this.#update(tx, id, {
          sourceFile: file,
          mediaExpiresAt: this.#mediaExpiry(tx, ownerId),
          audioRemoved: false,
        });
        const { title } = row;
        if (promise)
          recordPromise(tx, { userId: ownerId, songId: id, title, version: promise, now: now() });
        this.#startJob(tx, row, kind);
        return {
          detail: this.#detail(tx, this.#owned(tx, ownerId, id)),
          replaced: row.sourceFile,
        };
      }),
    );
    jobs.announce();
    if (replaced) await store.remove([replaced]);
    return detail;
  }

  edit(ownerId: string, id: string, revision: number, edits: Edit[]): SongDetail {
    return writeTransaction(this.deps.db, (tx) => {
      const row = this.#owned(tx, ownerId, id);
      const analysis = this.#applyEdits(this.#analysis(row, revision), edits);
      this.#update(tx, id, {
        analysis,
        title: analysis.title,
        artist: analysis.artist,
        revision: row.revision + 1,
      });
      return this.#detail(tx, this.#owned(tx, ownerId, id));
    });
  }

  /** The song as the player sees it. A 409 with the current revision when they see an old one. */
  analysisAt(ownerId: string, id: string, revision: number): SongAnalysis {
    return this.deps.db.transaction((tx) => this.#analysis(this.#owned(tx, ownerId, id), revision));
  }

  rearrange(ownerId: string, id: string, revision: number, request: RearrangeRequest): SongDetail {
    const detail = writeTransaction(this.deps.db, (tx) => {
      const row = this.#owned(tx, ownerId, id);
      this.#analysis(row, revision);
      this.#update(tx, id, NO_ERROR);
      this.deps.jobs.enqueue(tx, { songId: id, ownerId, kind: "rearrange" }, request);
      return this.#detail(tx, this.#owned(tx, ownerId, id));
    });
    this.deps.jobs.announce();
    return detail;
  }

  retry(ownerId: string, id: string): SongDetail {
    const { db, config, jobs } = this.deps;
    const detail = writeTransaction(db, (tx) => {
      const row = this.#owned(tx, ownerId, id);
      if (this.#jobKinds(tx, id).some((kind) => kind !== "rearrange"))
        throw conflict("This song is already being worked on.");
      if (row.status === "ready" && !row.sourceFile && this.#tracks(tx, id).length > 0)
        throw conflict("There is nothing to retry.");
      if (!row.sourceFile && !row.youtubeId)
        throw new HttpError(409, "audio_expired", "The audio is no longer stored. Add it again.");
      if (!row.sourceFile && !config.ytdlpEnabled)
        throw new HttpError(409, YTDLP_DISABLED.errorCode, YTDLP_DISABLED.errorMessage);
      this.#startJob(tx, row, row.status === "ready" ? "separate" : "analyze");
      return this.#detail(tx, this.#owned(tx, ownerId, id));
    });
    jobs.announce();
    return detail;
  }

  /** Rows go first. From then on no route can reach the files, even if deleting them takes a while. */
  async delete(ownerId: string, id: string): Promise<void> {
    const { db, store, now } = this.deps;
    const files = writeTransaction(db, (tx) => {
      const row = this.#owned(tx, ownerId, id);
      const staged = tx
        .select({ file: stagedTrack.file })
        .from(stagedTrack)
        .innerJoin(job, eq(job.id, stagedTrack.jobId))
        .where(eq(job.songId, id))
        .all();
      const tracks = this.#tracks(tx, id);
      noteSongDeleted(tx, id, now());
      tx.delete(song).where(eq(song.id, id)).run();
      return [
        ...[...staged, ...tracks].map(({ file }) => file),
        ...(row.sourceFile ? [row.sourceFile] : []),
      ];
    });
    await store.remove(files);
  }

  trackFile(ownerId: string, id: string, kind: TrackKind): string {
    const row = this.deps.db
      .select({ file: track.file })
      .from(track)
      .innerJoin(song, eq(song.id, track.songId))
      .where(and(eq(song.id, id), eq(song.ownerId, ownerId), eq(track.kind, kind)))
      .get();
    if (!row) throw notFound();
    return row.file;
  }

  async #keepingFile<T>(file: string, run: () => T): Promise<T> {
    try {
      return run();
    } catch (error) {
      await this.deps.store.remove([file]);
      throw error;
    }
  }

  #create(
    ownerId: string,
    analyze: boolean,
    promise: Promised | null,
    values: Pick<SongRow, "title" | "source"> & Partial<SongRow>,
  ): SongDetail {
    const { db, jobs, now } = this.deps;
    const id = crypto.randomUUID();
    const detail = writeTransaction(db, (tx) => {
      tx.insert(song)
        .values({
          ...values,
          id,
          ownerId,
          status: analyze ? "queued" : "needs_audio",
          mediaExpiresAt: values.sourceFile ? this.#mediaExpiry(tx, ownerId) : null,
          createdAt: now(),
          updatedAt: now(),
        })
        .run();
      const { title } = values;
      if (promise)
        recordPromise(tx, { userId: ownerId, songId: id, title, version: promise, now: now() });
      if (analyze) jobs.enqueue(tx, { songId: id, ownerId, kind: "analyze" });
      return this.#detail(tx, this.#owned(tx, ownerId, id));
    });
    jobs.announce();
    return detail;
  }

  #owned(tx: Tx, ownerId: string, id: string): SongRow {
    const row = tx
      .select()
      .from(song)
      .where(and(eq(song.id, id), eq(song.ownerId, ownerId)))
      .get();
    if (!row) throw notFound();
    return row;
  }

  #detail(tx: Tx, row: SongRow): SongDetail {
    const jobs = tx.select().from(job).where(eq(job.songId, row.id)).all();
    return songDetail(row, jobs, this.#tracks(tx, row.id));
  }

  #tracks(tx: Tx, songId: string) {
    return tx.select().from(track).where(eq(track.songId, songId)).all();
  }

  #jobKinds(tx: Tx, songId: string): JobKind[] {
    const rows = tx.select({ kind: job.kind }).from(job).where(eq(job.songId, songId)).all();
    return rows.map((row) => row.kind);
  }

  /** What new audio leads to: a full analysis, or only new stems when the song already has one. */
  #attachKind(tx: Tx, row: SongRow): "analyze" | "separate" {
    if (this.#jobKinds(tx, row.id).some((kind) => kind !== "rearrange"))
      throw conflict("This song is already being worked on.");
    return row.status === "ready" ? "separate" : "analyze";
  }

  #startJob(tx: Tx, row: SongRow, kind: "analyze" | "separate"): void {
    this.#update(tx, row.id, {
      ...NO_ERROR,
      ...(kind === "analyze" ? { status: "queued" as const, astra: null } : {}),
    });
    this.deps.jobs.enqueue(tx, { songId: row.id, ownerId: row.ownerId, kind });
  }

  #analysis(row: SongRow, revision: number): SongAnalysis {
    if (!row.analysis) throw conflict("This song has not been analyzed yet.");
    if (row.revision !== revision) throw stale(row.revision);
    return row.analysis;
  }

  #applyEdits(analysis: SongAnalysis, edits: Edit[]): SongAnalysis {
    let edited: SongAnalysis;
    try {
      edited = this.deps.applyEdits(analysis, edits);
    } catch (error) {
      if (error instanceof Error && error.name === "EditError")
        throw new HttpError(400, "invalid_request", error.message);
      throw error;
    }
    if (findSongProblems(edited).length > 0)
      throw new HttpError(400, "invalid_request", "That change does not fit this song.");
    return edited;
  }

  #update(tx: Tx, id: string, values: Partial<SongRow>): void {
    tx.update(song)
      .set({ ...values, updatedAt: this.deps.now() })
      .where(eq(song.id, id))
      .run();
  }

  #mediaExpiry(tx: Tx, ownerId: string): number | null {
    return mediaExpiry(tx, ownerId, this.deps.now(), this.deps.config.mediaTtlHours);
  }
}
