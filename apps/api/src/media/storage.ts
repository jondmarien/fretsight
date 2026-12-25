import type { UserStorage } from "@fretsight/schema";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { type Db, type Tx, writeTransaction } from "../db/client.ts";
import { job, song, track, user } from "../db/schema.ts";
import { HttpError, notFound } from "../errors.ts";
import type { MediaStore } from "./store.ts";

interface StorageDeps {
  db: Db;
  store: MediaStore;
  now: () => number;
}

/** Takes the audio from a song and returns the files to delete. Its tab and edits stay. */
export function forgetAudio(
  tx: Tx,
  { id, sourceFile }: { id: string; sourceFile: string | null },
  now: number,
): string[] {
  const tracks = tx.delete(track).where(eq(track.songId, id)).returning().all();
  tx.update(song)
    .set({ sourceFile: null, mediaExpiresAt: null, updatedAt: now })
    .where(eq(song.id, id))
    .run();
  return [...tracks.map((row) => row.file), ...(sourceFile ? [sourceFile] : [])];
}

/**
 * Refuses new audio for people who have used up their space. The song it is for does not count, since
 * its old audio is replaced. Songs already on their way can still end up a little over the limit.
 */
export function assertRoom(
  tx: Tx | Db,
  store: MediaStore,
  maxBytes: number,
  ownerId: string,
  songId = "",
): void {
  const owner = tx.select({ role: user.role }).from(user).where(eq(user.id, ownerId)).get();
  if (owner?.role === "admin") return;
  const others = and(eq(song.ownerId, ownerId), ne(song.id, songId));
  const files = [
    ...tx
      .select({ file: track.file })
      .from(track)
      .innerJoin(song, eq(song.id, track.songId))
      .where(others)
      .all(),
    ...tx.select({ file: song.sourceFile }).from(song).where(others).all(),
  ];
  const used = files.reduce((sum, { file }) => sum + (file ? store.size(file) : 0), 0);
  if (used >= maxBytes)
    throw new HttpError(409, "storage_full", "You have used up your space for audio.");
}

/** For the admin, so it covers the songs of everybody. */
export class AudioStorage {
  constructor(private readonly deps: StorageDeps) {}

  /** Measured on the disk, so it is never out of step with what is really there. */
  async users(): Promise<UserStorage[]> {
    const { db, store } = this.deps;
    const sizes = new Map((await store.list()).map(({ name, bytes }) => [name, bytes]));
    const about = { id: song.id, ownerId: song.ownerId, title: song.title, artist: song.artist };
    const files = [
      ...db
        .select({ ...about, file: track.file })
        .from(track)
        .innerJoin(song, eq(song.id, track.songId))
        .all(),
      ...db
        .select({ ...about, file: song.sourceFile })
        .from(song)
        .where(isNotNull(song.sourceFile))
        .all(),
    ];
    const byOwner = Map.groupBy(files, (row) => row.ownerId);
    return [...byOwner].map(([userId, owned]) => ({
      userId,
      songs: [...Map.groupBy(owned, (row) => row.id)]
        .map(([id, rows]) => ({
          id,
          title: rows[0]?.title ?? "",
          artist: rows[0]?.artist ?? null,
          bytes: rows.reduce((sum, row) => sum + (sizes.get(row.file ?? "") ?? 0), 0),
        }))
        .sort((a, b) => b.bytes - a.bytes),
    }));
  }

  /** Rows go first, like when a whole song is deleted. */
  async remove(songId: string): Promise<void> {
    const { db, store, now } = this.deps;
    const files = writeTransaction(db, (tx) => {
      const row = tx
        .select({ id: song.id, sourceFile: song.sourceFile })
        .from(song)
        .where(eq(song.id, songId))
        .get();
      if (!row) throw notFound();
      if (tx.select().from(job).where(eq(job.songId, songId)).get())
        throw new HttpError(
          409,
          "conflict",
          "This song is being worked on. Try again in a minute.",
        );
      const forgotten = forgetAudio(tx, row, now());
      if (forgotten.length > 0)
        tx.update(song).set({ audioRemoved: true }).where(eq(song.id, songId)).run();
      return forgotten;
    });
    await store.remove(files);
  }
}
